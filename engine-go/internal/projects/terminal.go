package projects

import (
	"context"
	"fmt"
	"io"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

const (
	maxRunningPerService  = 3
	maxSessionsPerService = 30
	maxLinesPerService    = 5000
	maxLineChars          = 8000
	// Output without a new line (a prompt like "Continue? (y/n)") shows after this pause.
	partialFlush = 150 * time.Millisecond
)

// TerminalSession is one command run in an app's console.
type TerminalSession struct {
	ID              string `json:"id"`
	ServiceID       string `json:"serviceId"`
	Command         string `json:"command"`
	State           string `json:"state"` // running | exited | killed | failed
	ExitCode        *int   `json:"exitCode"`
	StartedByUserID string `json:"startedByUserId"`
	StartedAt       int64  `json:"startedAt"`
	FinishedAt      *int64 `json:"finishedAt"`
}

// TerminalLine is a line of a command's input or output.
type TerminalLine struct {
	Seq       int64  `json:"seq"`
	SessionID string `json:"sessionId"`
	Stream    string `json:"stream"` // stdout | stderr | stdin | system
	Text      string `json:"text"`
	Ts        int64  `json:"ts"`
}

// TerminalFeed is a console's commands and its lines after a cursor.
type TerminalFeed struct {
	Sessions []TerminalSession `json:"sessions"`
	Lines    []TerminalLine    `json:"lines"`
	Cursor   int64             `json:"cursor"`
}

type console struct {
	noted    map[string]bool // runtime notes already said: each once per console
	sessions []*TerminalSession
	lines    []TerminalLine
}

type runningCommand struct {
	session *TerminalSession
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	secrets []string
}

// Terminal is the app console (16-v0-feature-parity "terminal"): shell commands in the app's
// folder with its settings and runtime on PATH, typed into, kept in memory per service and
// polled with a cursor. Commands don't outlive the engine (apps do, under the supervisor).
type Terminal struct {
	Projects *Service
	BaseEnv  func() map[string]string

	mu       sync.Mutex
	consoles map[string]*console
	running  map[string]*runningCommand
	seq      int64
}

func (t *Terminal) console(serviceID string) *console {
	if t.consoles == nil {
		t.consoles = map[string]*console{}
		t.running = map[string]*runningCommand{}
	}
	c := t.consoles[serviceID]
	if c == nil {
		c = &console{noted: map[string]bool{}}
		t.consoles[serviceID] = c
	}
	return c
}

// push adds a line; t.mu is held.
func (t *Terminal) push(serviceID, sessionID, stream, text string, secrets []string) {
	if units := utf16.Encode([]rune(text)); len(units) > maxLineChars {
		text = string(utf16.Decode(units[:maxLineChars])) + "…"
	}
	for _, s := range secrets {
		text = strings.ReplaceAll(text, s, Mask)
	}
	c := t.console(serviceID)
	t.seq++
	c.lines = append(c.lines, TerminalLine{Seq: t.seq, SessionID: sessionID, Stream: stream, Text: text, Ts: nowMs()})
	if n := len(c.lines); n > maxLinesPerService {
		c.lines = append([]TerminalLine(nil), c.lines[n-maxLinesPerService:]...)
	}
}

func (t *Terminal) say(serviceID, sessionID, stream, text string, secrets []string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.push(serviceID, sessionID, stream, text, secrets)
}

func copySession(s *TerminalSession) TerminalSession { return *s }

// Run starts a command in the app's folder.
func (t *Terminal) Run(ctx context.Context, c Caller, serviceID, command string) (TerminalSession, error) {
	svc, err := t.Projects.service(ctx, c, serviceID)
	if err != nil {
		return TerminalSession{}, err
	}
	t.mu.Lock()
	t.console(svc.ID)
	n := 0
	for _, r := range t.running {
		if r.session.ServiceID == svc.ID {
			n++
		}
	}
	if n >= maxRunningPerService {
		t.mu.Unlock()
		return TerminalSession{}, &Error{Code: "TOO_MANY_REQUESTS",
			Message: fmt.Sprintf("%d commands are already running. Stop one first.", maxRunningPerService)}
	}
	session := &TerminalSession{ID: ids.UUIDv7(), ServiceID: svc.ID, Command: command, State: "running",
		StartedByUserID: c.UserID, StartedAt: nowMs()}
	con := t.console(svc.ID)
	con.sessions = append(con.sessions, session)
	t.trim(con)
	t.push(svc.ID, session.ID, "stdin", command, nil)
	t.mu.Unlock()

	shown := command
	if units := utf16.Encode([]rune(command)); len(units) > 200 {
		shown = string(utf16.Decode(units[:200])) + "…"
	}
	if err := t.Projects.audit(ctx, t.Projects.DB, c, "terminal.command", svc.ID, map[string]any{"command": shown}); err != nil {
		return TerminalSession{}, err
	}

	note := func(line string) {
		t.mu.Lock()
		defer t.mu.Unlock()
		if con.noted[line] {
			return
		}
		con.noted[line] = true
		t.push(svc.ID, session.ID, "system", line, nil)
	}
	env, secrets, workdir, err := t.environment(ctx, svc, note)
	fail := func(msg string) (TerminalSession, error) {
		t.mu.Lock()
		defer t.mu.Unlock()
		t.finish(session, "failed", nil)
		t.push(svc.ID, session.ID, "system", msg, nil)
		return copySession(session), nil
	}
	if err != nil {
		return fail("Couldn't start: " + err.Error())
	}
	cmd := shellCommand(command)
	cmd.Dir = workdir
	cmd.Env = envPairs(env)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return fail("Couldn't start: " + err.Error())
	}
	stdout := &consoleWriter{t: t, serviceID: svc.ID, sessionID: session.ID, stream: "stdout", secrets: secrets}
	stderr := &consoleWriter{t: t, serviceID: svc.ID, sessionID: session.ID, stream: "stderr", secrets: secrets}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	// A grandchild holding the output open doesn't keep the command running once it exited.
	cmd.WaitDelay = 2 * time.Second
	if err := cmd.Start(); err != nil {
		return fail("Couldn't run it: " + err.Error())
	}
	t.mu.Lock()
	t.running[session.ID] = &runningCommand{session: session, cmd: cmd, stdin: stdin, secrets: secrets}
	out := copySession(session)
	t.mu.Unlock()
	go func() {
		_ = cmd.Wait()
		stdout.flush()
		stderr.flush()
		t.mu.Lock()
		defer t.mu.Unlock()
		if session.State == "running" {
			code := cmd.ProcessState.ExitCode()
			if code < 0 {
				t.finish(session, "killed", nil)
			} else {
				t.finish(session, "exited", &code)
			}
		}
		exit := "Stopped"
		if session.State != "killed" {
			exit = "Exited with code ?"
			if session.ExitCode != nil {
				exit = fmt.Sprintf("Exited with code %d", *session.ExitCode)
			}
		}
		t.push(svc.ID, session.ID, "system", exit, nil)
	}()
	return out, nil
}

// environment is the app's: the engine's base, its runtime, its settings, then console bits.
func (t *Terminal) environment(ctx context.Context, svc *db.ServiceRow, note func(string)) (map[string]string, []string, string, error) {
	workdir, err := native.Workdir(svc.Source.Path, svc.Plan)
	if err != nil {
		return nil, nil, "", err
	}
	settings, err := db.ListEnv(ctx, t.Projects.DB, svc.WorkspaceID, svc.ID)
	if err != nil {
		return nil, nil, "", err
	}
	appEnv := map[string]string{}
	var port *int
	if svc.Port.Valid {
		p := int(svc.Port.Int64)
		port = &p
	}
	if svc.Plan != nil {
		if appEnv, _, err = ServiceEnv(*svc.Plan, settings, t.Projects.Secrets, port); err != nil {
			return nil, nil, "", err
		}
	}
	var pathDirs []string
	if svc.Plan != nil {
		if rt, err := native.EnsureRuntime(svc.Plan.Runtime, note); err != nil {
			note("Couldn't prepare the app's runtime, so using what's on this computer: " + err.Error())
		} else {
			pathDirs = rt.PathDirs
		}
	}
	var secrets []string
	for _, s := range settings {
		if s.Secret {
			if plain, err := t.Projects.Secrets.Decrypt(s.Value); err == nil && len(utf16.Encode([]rune(plain))) >= 4 {
				secrets = append(secrets, plain)
			}
		}
	}
	env := map[string]string{}
	if t.BaseEnv != nil {
		for k, v := range t.BaseEnv() {
			env[k] = v
		}
	}
	for k, v := range appEnv {
		env[k] = v
	}
	env["FORCE_COLOR"], env["TERM"], env["CI"] = "2", "xterm-256color", "1"
	return native.WithPath(env, pathDirs), secrets, workdir, nil
}

func envPairs(env map[string]string) []string {
	out := make([]string, 0, len(env))
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}

// finish ends a session; t.mu is held.
func (t *Terminal) finish(s *TerminalSession, state string, code *int) {
	now := nowMs()
	s.State, s.ExitCode, s.FinishedAt = state, code, &now
	delete(t.running, s.ID)
}

// trim forgets the oldest finished commands past the limit; t.mu is held.
func (t *Terminal) trim(c *console) {
	for len(c.sessions) > maxSessionsPerService {
		index := -1
		for i, s := range c.sessions {
			if s.State != "running" {
				index = i
				break
			}
		}
		if index < 0 {
			return
		}
		gone := c.sessions[index].ID
		c.sessions = append(c.sessions[:index:index], c.sessions[index+1:]...)
		kept := c.lines[:0:0]
		for _, l := range c.lines {
			if l.SessionID != gone {
				kept = append(kept, l)
			}
		}
		c.lines = kept
	}
}

// Feed is a console's commands and its lines after cursor (the last 2000 of them).
func (t *Terminal) Feed(ctx context.Context, c Caller, serviceID string, cursor int64) (TerminalFeed, error) {
	svc, err := t.Projects.service(ctx, c, serviceID)
	if err != nil {
		return TerminalFeed{}, err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	out := TerminalFeed{Sessions: []TerminalSession{}, Lines: []TerminalLine{}, Cursor: cursor}
	con := t.consoles[svc.ID]
	if con == nil {
		return out, nil
	}
	for _, s := range con.sessions {
		out.Sessions = append(out.Sessions, *s)
	}
	for _, l := range con.lines {
		if l.Seq > cursor {
			out.Lines = append(out.Lines, l)
		}
	}
	if n := len(out.Lines); n > 0 {
		out.Cursor = out.Lines[n-1].Seq
		if n > 2000 {
			out.Lines = out.Lines[n-2000:]
		}
	}
	return out, nil
}

func (t *Terminal) owned(ctx context.Context, c Caller, sessionID string) (*runningCommand, error) {
	t.mu.Lock()
	r := t.running[sessionID]
	t.mu.Unlock()
	if r == nil {
		return nil, &Error{Code: "NOT_FOUND", Message: "That command isn't running anymore"}
	}
	// The service is in the caller's workspace.
	if _, err := t.Projects.service(ctx, c, r.session.ServiceID); err != nil {
		return nil, err
	}
	return r, nil
}

// Input types into a running command (a new line is added).
func (t *Terminal) Input(ctx context.Context, c Caller, sessionID, data string) (TerminalSession, error) {
	r, err := t.owned(ctx, c, sessionID)
	if err != nil {
		return TerminalSession{}, err
	}
	t.mu.Lock()
	t.push(r.session.ServiceID, sessionID, "stdin", data, r.secrets)
	out := copySession(r.session)
	t.mu.Unlock()
	_, _ = io.WriteString(r.stdin, data+"\n")
	return out, nil
}

// Kill stops a running command and everything it started.
func (t *Terminal) Kill(ctx context.Context, c Caller, sessionID string) (TerminalSession, error) {
	r, err := t.owned(ctx, c, sessionID)
	if err != nil {
		return TerminalSession{}, err
	}
	t.mu.Lock()
	now := nowMs()
	r.session.State, r.session.FinishedAt = "killed", &now
	delete(t.running, sessionID)
	out := copySession(r.session)
	t.mu.Unlock()
	killShell(r.cmd.Process.Pid)
	return out, nil
}

// Clear forgets a console's finished commands and their output.
func (t *Terminal) Clear(ctx context.Context, c Caller, serviceID string) (int, error) {
	svc, err := t.Projects.service(ctx, c, serviceID)
	if err != nil {
		return 0, err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	con := t.consoles[svc.ID]
	if con == nil {
		return 0, nil
	}
	done := map[string]bool{}
	var kept []*TerminalSession
	for _, s := range con.sessions {
		if s.State != "running" {
			done[s.ID] = true
		} else {
			kept = append(kept, s)
		}
	}
	con.sessions = kept
	var lines []TerminalLine
	for _, l := range con.lines {
		if !done[l.SessionID] {
			lines = append(lines, l)
		}
	}
	con.lines = lines
	con.noted = map[string]bool{}
	return len(done), nil
}

// Forget stops the commands of removed services and drops their output.
func (t *Terminal) Forget(serviceIDs []string) {
	t.mu.Lock()
	defer t.mu.Unlock()
	gone := map[string]bool{}
	for _, id := range serviceIDs {
		gone[id] = true
		delete(t.consoles, id)
	}
	for id, r := range t.running {
		if gone[r.session.ServiceID] {
			killShell(r.cmd.Process.Pid)
			delete(t.running, id)
		}
	}
}

// Shutdown stops every running command.
func (t *Terminal) Shutdown() {
	t.mu.Lock()
	defer t.mu.Unlock()
	for id, r := range t.running {
		killShell(r.cmd.Process.Pid)
		delete(t.running, id)
	}
}

var newline = regexp.MustCompile(`\r?\n`)

// consoleWriter turns output into lines; a partial line shows after a short pause.
type consoleWriter struct {
	t                            *Terminal
	serviceID, sessionID, stream string
	secrets                      []string

	mu      sync.Mutex
	partial string
	timer   *time.Timer
}

func (w *consoleWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.timer != nil {
		w.timer.Stop()
	}
	parts := newline.Split(w.partial+string(p), -1)
	w.partial = parts[len(parts)-1]
	for _, line := range parts[:len(parts)-1] {
		// Progress bars redraw with \r: keep only the latest state of the line.
		if strings.Contains(line, "\r") {
			last := ""
			for _, seg := range strings.Split(line, "\r") {
				if seg != "" {
					last = seg
				}
			}
			line = last
		}
		w.t.say(w.serviceID, w.sessionID, w.stream, line, w.secrets)
	}
	if w.partial != "" {
		w.timer = time.AfterFunc(partialFlush, w.flush)
	}
	return len(p), nil
}

func (w *consoleWriter) flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.partial != "" {
		w.t.say(w.serviceID, w.sessionID, w.stream, w.partial, w.secrets)
		w.partial = ""
	}
}
