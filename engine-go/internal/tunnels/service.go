package tunnels

import (
	"bufio"
	"context"
	"database/sql"
	"fmt"
	"io"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

var (
	quickURL  = regexp.MustCompile(`(?i)https://[a-z0-9-]+\.trycloudflare\.com`)
	connected = regexp.MustCompile(`(?i)Registered tunnel connection|Connection [0-9a-f-]+ registered`)
	jwt       = regexp.MustCompile(`eyJ[A-Za-z0-9_-]{20,}`)
	errorLine = regexp.MustCompile(`(?i)ERR|error|failed`)
)

const (
	maxLogLines = 80
	maxRestarts = 5
)

// Status is an app's tunnel.
type Status struct {
	Configured bool     `json:"configured"`
	Kind       *string  `json:"kind"` // quick | token
	Hostname   *string  `json:"hostname"`
	AutoStart  bool     `json:"autoStart"`
	State      string   `json:"state"` // off | installing | starting | online | failed
	PublicURL  *string  `json:"publicUrl"`
	Error      *string  `json:"error"`
	Logs       []string `json:"logs"`
}

// Row is a row of `tunnels`.
type Row struct {
	ID, WorkspaceID, ServiceID, Kind string
	Token, Hostname                  *string // Token is sealed
	Enabled                          bool
	CreatedAt, UpdatedAt             int64
}

type live struct {
	state     string
	publicURL *string
	err       *string
	logs      []string
	cmd       *exec.Cmd
	stopping  bool
	restarts  int
}

// Service runs apps' tunnels.
type Service struct {
	DB          *db.DB
	Secrets     *secretbox.Box
	Cloudflared *Cloudflared
	Events      *events.Bus
	Log         func(string)
	Now         func() time.Time

	mu   sync.Mutex
	live map[string]*live
}

func fail(code, msg string) error { return &projects.Error{Code: code, Message: msg} }

func (s *Service) now() int64 {
	if s.Now != nil {
		return s.Now().UnixMilli()
	}
	return time.Now().UnixMilli()
}

func (s *Service) service(ctx context.Context, c projects.Caller, id string) (*db.ServiceRow, error) {
	svc, err := db.GetService(ctx, s.DB, c.WorkspaceID, id)
	if err == nil && svc == nil {
		err = fail("NOT_FOUND", "App not found")
	}
	return svc, err
}

const rowCols = `id, workspace_id, service_id, kind, token, hostname, enabled, created_at, updated_at`

func (s *Service) rows(ctx context.Context, where string, args ...any) ([]Row, error) {
	rs, err := s.DB.QueryContext(ctx, `SELECT `+rowCols+` FROM tunnels WHERE `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rs.Close()
	var out []Row
	for rs.Next() {
		var r Row
		var token, host sql.NullString
		if err := rs.Scan(&r.ID, &r.WorkspaceID, &r.ServiceID, &r.Kind, &token, &host, &r.Enabled, &r.CreatedAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		if token.Valid {
			r.Token = &token.String
		}
		if host.Valid {
			r.Hostname = &host.String
		}
		out = append(out, r)
	}
	return out, rs.Err()
}

func (s *Service) row(ctx context.Context, workspaceID, serviceID string) (*Row, error) {
	rows, err := s.rows(ctx, `workspace_id = ? AND service_id = ?`, workspaceID, serviceID)
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &rows[0], nil
}

func (s *Service) audit(ctx context.Context, c projects.Caller, action, target string, meta map[string]any) error {
	return db.AppendAudit(ctx, s.DB, db.Audit{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ActorUserID: c.UserID,
		ActorDevID: c.DeviceID, Action: action, Target: target, Metadata: meta, At: s.now()})
}

func (s *Service) emit(svc *db.ServiceRow, state string) {
	s.Events.Emit("tunnel.changed", svc.WorkspaceID, map[string]any{"projectId": svc.ProjectID, "serviceId": svc.ID, "state": state})
}

func (s *Service) status(r *Row, serviceID string) Status {
	out := Status{State: "off", Logs: []string{}}
	if r != nil {
		out.Configured, out.Kind, out.Hostname, out.AutoStart = true, &r.Kind, r.Hostname, r.Enabled
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if l := s.live[serviceID]; l != nil {
		out.State, out.PublicURL, out.Error = l.state, l.publicURL, l.err
		out.Logs = append(out.Logs, l.logs[max(0, len(l.logs)-maxLogLines):]...)
	}
	return out
}

// Get is an app's tunnel.
func (s *Service) Get(ctx context.Context, c projects.Caller, id string) (Status, error) {
	svc, err := s.service(ctx, c, id)
	if err != nil {
		return Status{}, err
	}
	r, err := s.row(ctx, c.WorkspaceID, svc.ID)
	if err != nil {
		return Status{}, err
	}
	return s.status(r, svc.ID), nil
}

// StartInput is how to put an app online.
type StartInput struct {
	Kind      string
	Token     string // "" reuses the stored one
	Hostname  string
	AutoStart bool
}

// Start puts an app online: quick needs no account (a random trycloudflare.com address); token
// runs the user's named tunnel.
func (s *Service) Start(ctx context.Context, c projects.Caller, id string, in StartInput) (Status, error) {
	svc, err := s.service(ctx, c, id)
	if err != nil {
		return Status{}, err
	}
	existing, err := s.row(ctx, c.WorkspaceID, svc.ID)
	if err != nil {
		return Status{}, err
	}
	if in.Kind == "quick" && !svc.Port.Valid {
		return Status{}, fail("BAD_REQUEST", "This app doesn't serve a website, so there's nothing to put online")
	}
	var token *string
	if in.Kind == "token" {
		switch {
		case in.Token != "":
			sealed := s.Secrets.Encrypt(in.Token)
			token = &sealed
		case existing != nil && existing.Kind == "token" && existing.Token != nil:
			token = existing.Token
		default:
			return Status{}, fail("BAD_REQUEST", "Paste the tunnel token from your Cloudflare dashboard")
		}
	}
	at := s.now()
	r := Row{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ServiceID: svc.ID, Kind: in.Kind, Token: token, Enabled: in.AutoStart, CreatedAt: at, UpdatedAt: at}
	if existing != nil {
		r.ID, r.CreatedAt = existing.ID, existing.CreatedAt
	}
	if in.Kind == "token" {
		switch {
		case in.Hostname != "":
			r.Hostname = &in.Hostname
		case existing != nil:
			r.Hostname = existing.Hostname
		}
	}
	// One tunnel per app: it replaces any previous one.
	if err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM tunnels WHERE workspace_id = ? AND service_id = ?`, r.WorkspaceID, r.ServiceID); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO tunnels (`+rowCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			r.ID, r.WorkspaceID, r.ServiceID, r.Kind, r.Token, r.Hostname, r.Enabled, r.CreatedAt, r.UpdatedAt)
		return err
	}); err != nil {
		return Status{}, err
	}
	if err := s.audit(ctx, c, "tunnel.started", svc.ID, map[string]any{"kind": r.Kind, "hostname": r.Hostname}); err != nil {
		return Status{}, err
	}
	s.stopLive(svc.ID)
	s.launch(svc, r)
	return s.status(&r, svc.ID), nil
}

// Stop takes an app offline, and it stays off when the engine starts again.
func (s *Service) Stop(ctx context.Context, c projects.Caller, id string) (Status, error) {
	svc, err := s.service(ctx, c, id)
	if err != nil {
		return Status{}, err
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE tunnels SET enabled = 0, updated_at = ? WHERE workspace_id = ? AND service_id = ?`,
		s.now(), c.WorkspaceID, svc.ID); err != nil {
		return Status{}, err
	}
	s.drop(svc.ID)
	s.emit(svc, "off")
	if err := s.audit(ctx, c, "tunnel.stopped", svc.ID, nil); err != nil {
		return Status{}, err
	}
	r, err := s.row(ctx, c.WorkspaceID, svc.ID)
	if err != nil {
		return Status{}, err
	}
	return s.status(r, svc.ID), nil
}

// Remove stops and forgets the tunnel, its stored token included.
func (s *Service) Remove(ctx context.Context, c projects.Caller, id string) (Status, error) {
	svc, err := s.service(ctx, c, id)
	if err != nil {
		return Status{}, err
	}
	s.drop(svc.ID)
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM tunnels WHERE workspace_id = ? AND service_id = ?`, c.WorkspaceID, svc.ID); err != nil {
		return Status{}, err
	}
	s.emit(svc, "off")
	if err := s.audit(ctx, c, "tunnel.removed", svc.ID, nil); err != nil {
		return Status{}, err
	}
	return s.status(nil, svc.ID), nil
}

func (s *Service) launch(svc *db.ServiceRow, r Row) {
	s.mu.Lock()
	if s.live == nil {
		s.live = map[string]*live{}
	}
	l := s.live[svc.ID]
	if l == nil {
		l = &live{}
		s.live[svc.ID] = l
	}
	l.state, l.publicURL, l.err, l.stopping = "installing", nil, nil, false
	s.mu.Unlock()
	s.emit(svc, "installing")
	set := func(state string) {
		s.mu.Lock()
		changed := l.state != state
		l.state = state
		s.mu.Unlock()
		if changed {
			s.emit(svc, state)
		}
	}
	note := func(line string) {
		s.mu.Lock()
		l.logs = append(l.logs, line)
		if len(l.logs) > maxLogLines*2 {
			l.logs = append([]string(nil), l.logs[len(l.logs)-maxLogLines:]...)
		}
		s.mu.Unlock()
	}
	failed := func(msg string) {
		set("failed")
		s.mu.Lock()
		l.err = &msg
		s.mu.Unlock()
	}
	go func() {
		exe, err := s.Cloudflared.Ensure(context.Background(), note)
		if err != nil {
			failed(err.Error())
			return
		}
		s.mu.Lock()
		stopping := l.stopping
		s.mu.Unlock()
		if stopping {
			return
		}
		set("starting")
		args := []string{"tunnel", "--no-autoupdate", "--url", fmt.Sprintf("http://127.0.0.1:%d", svc.Port.Int64)}
		if r.Kind == "token" {
			args = []string{"tunnel", "--no-autoupdate", "run"}
		}
		cmd := exec.Command(exe, args...)
		cmd.Env = os.Environ()
		// The token goes in the environment, not the arguments, so other users can't read it.
		if r.Kind == "token" && r.Token != nil {
			plain, err := s.Secrets.Decrypt(*r.Token)
			if err != nil {
				failed("The stored tunnel token can't be opened. Paste it again.")
				return
			}
			cmd.Env = append(cmd.Env, "TUNNEL_TOKEN="+plain)
		}
		hide(cmd)
		stdout, _ := cmd.StdoutPipe()
		stderr, _ := cmd.StderrPipe()
		if err := cmd.Start(); err != nil {
			failed("Couldn't run cloudflared: " + err.Error())
			return
		}
		s.mu.Lock()
		l.cmd = cmd
		s.mu.Unlock()
		onLine := func(line string) {
			if strings.TrimSpace(line) == "" {
				return
			}
			note(jwt.ReplaceAllString(line, "••••••"))
			if r.Kind == "quick" {
				if url := quickURL.FindString(line); url != "" {
					s.mu.Lock()
					l.publicURL = &url
					s.mu.Unlock()
				}
			}
			if connected.MatchString(line) {
				set("online")
				s.mu.Lock()
				l.restarts = 0
				if r.Kind == "token" && r.Hostname != nil {
					url := "https://" + *r.Hostname
					l.publicURL = &url
				}
				s.mu.Unlock()
			}
		}
		var readers sync.WaitGroup
		read := func(stream io.Reader) {
			defer readers.Done()
			lines := bufio.NewScanner(stream)
			lines.Buffer(make([]byte, 64*1024), 1024*1024)
			for lines.Scan() {
				onLine(strings.TrimRight(lines.Text(), "\r"))
			}
		}
		readers.Add(2)
		go read(stdout)
		go read(stderr)
		readers.Wait()
		_ = cmd.Wait()
		s.mu.Lock()
		if l.cmd != cmd {
			s.mu.Unlock()
			return
		}
		l.cmd = nil
		if l.stopping {
			s.mu.Unlock()
			return
		}
		l.publicURL = nil
		last := ""
		for i := len(l.logs) - 1; i >= 0; i-- {
			if errorLine.MatchString(l.logs[i]) {
				last = ": " + l.logs[i]
				break
			}
		}
		msg := fmt.Sprintf("cloudflared stopped (code %d)%s", cmd.ProcessState.ExitCode(), last)
		l.err = &msg
		retry := l.restarts < maxRestarts
		var delay time.Duration
		if retry {
			l.restarts++
			delay = 2 * time.Second << (l.restarts - 1)
		}
		s.mu.Unlock()
		set("failed")
		if retry {
			note(fmt.Sprintf("Trying again in %ds", int(delay.Seconds())))
			time.AfterFunc(delay, func() {
				s.mu.Lock()
				current := !l.stopping && s.live[svc.ID] == l
				s.mu.Unlock()
				if current {
					s.launch(svc, r)
				}
			})
		}
	}()
}

// stopLive stops the tunnel's process, keeping what it said.
func (s *Service) stopLive(serviceID string) {
	s.mu.Lock()
	l := s.live[serviceID]
	if l == nil {
		s.mu.Unlock()
		return
	}
	l.stopping = true
	cmd := l.cmd
	l.cmd, l.state, l.publicURL = nil, "off", nil
	s.mu.Unlock()
	if cmd != nil && cmd.Process != nil {
		terminate(cmd)
	}
}

func (s *Service) drop(serviceID string) {
	s.stopLive(serviceID)
	s.mu.Lock()
	delete(s.live, serviceID)
	s.mu.Unlock()
}

// Resume starts the tunnels that were on when the engine last ran.
func (s *Service) Resume(ctx context.Context, workspaceID string) error {
	rows, err := s.rows(ctx, `workspace_id = ? AND enabled = 1`, workspaceID)
	if err != nil {
		return err
	}
	for _, r := range rows {
		svc, err := db.GetService(ctx, s.DB, workspaceID, r.ServiceID)
		if err != nil {
			return err
		}
		if svc != nil {
			if s.Log != nil {
				s.Log("Starting the tunnel for " + svc.ID)
			}
			s.launch(svc, r)
		}
	}
	return nil
}

// Forget stops removed apps' tunnels.
func (s *Service) Forget(ids []string) {
	for _, id := range ids {
		s.drop(id)
	}
}

// Shutdown stops every tunnel.
func (s *Service) Shutdown() {
	s.mu.Lock()
	var all []string
	for id := range s.live {
		all = append(all, id)
	}
	s.mu.Unlock()
	for _, id := range all {
		s.stopLive(id)
	}
}
