package supervisor

import (
	"fmt"
	"io"
	"os/exec"
	"sort"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/logs"
)

// After a forced kill, how long to wait for the exit before giving up on it.
const forceWait = 5 * time.Second

// ProcessError is a request the process table can't satisfy.
type ProcessError struct{ Code, Message string }

func (e *ProcessError) Error() string { return e.Message }

type entry struct {
	spec          Spec
	state         State
	log           *logs.Writer
	cmd           *exec.Cmd
	stdin         io.WriteCloser
	exited        chan struct{} // closed when the current child has fully exited
	stopRequested bool
	failureTimes  []time.Time
	consecutive   int
	restartTimer  *time.Timer
}

func live(state string) bool { return state != "exited" && state != "crashed" }

// Manager owns app processes: spawns them with argument arrays (never a shell), writes their
// output to log segments, applies the restart policy and stops whole process trees.
type Manager struct {
	mu      sync.Mutex
	entries map[string]*entry
	onState func(State)
}

func NewManager(onState func(State)) *Manager {
	if onState == nil {
		onState = func(State) {}
	}
	return &Manager{entries: map[string]*entry{}, onState: onState}
}

func (m *Manager) List() []State {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]State, 0, len(m.entries))
	for _, e := range m.entries {
		out = append(out, e.state)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func (m *Manager) Start(spec Spec) error {
	if err := spec.validate(); err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if existing, ok := m.entries[spec.ID]; ok && live(existing.state.State) {
		return &ProcessError{"ALREADY_RUNNING", fmt.Sprintf("Process %s is already running", spec.ID)}
	}
	e := &entry{
		spec:  spec,
		state: State{ID: spec.ID, State: "starting"},
		log:   logs.NewWriter(spec.LogDir, spec.DeploymentID),
	}
	m.entries[spec.ID] = e
	m.spawnLocked(e)
	return nil
}

func (m *Manager) Stop(id string, grace time.Duration) error {
	m.mu.Lock()
	e, ok := m.entries[id]
	if !ok {
		m.mu.Unlock()
		return &ProcessError{"NOT_FOUND", "No process " + id}
	}
	e.stopRequested = true
	if e.restartTimer != nil {
		e.restartTimer.Stop()
		e.restartTimer = nil
		e.log.System("Stopped")
		m.updateLocked(e, func(s *State) { s.State = "exited"; s.Pid = nil })
		m.mu.Unlock()
		return nil
	}
	if e.cmd == nil || e.cmd.Process == nil || !live(e.state.State) {
		m.mu.Unlock()
		return nil
	}
	pid, exited := e.cmd.Process.Pid, e.exited
	m.updateLocked(e, func(s *State) { s.State = "stopping" })
	m.mu.Unlock()

	e.log.System("Stopping…")
	asked := grace > 0 && SignalTree(pid, false)
	if asked && within(exited, grace) {
		return nil
	}
	if asked {
		e.log.System(fmt.Sprintf("Still running after %ds; forcing it to stop", int(grace.Round(time.Second)/time.Second)))
	}
	SignalTree(pid, true)
	within(exited, forceWait)
	return nil
}

// Shutdown stops every live process (the supervisor itself is stopping).
func (m *Manager) Shutdown(grace time.Duration) {
	var wg sync.WaitGroup
	for _, s := range m.List() {
		if live(s.State) {
			wg.Add(1)
			go func(id string) { defer wg.Done(); _ = m.Stop(id, grace) }(s.ID)
		}
	}
	wg.Wait()
}

func (m *Manager) Write(id, data string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if e, ok := m.entries[id]; ok && e.stdin != nil {
		_, _ = io.WriteString(e.stdin, data)
	}
}

type streamWriter struct {
	log    *logs.Writer
	stream string
}

func (s streamWriter) Write(p []byte) (int, error) {
	s.log.Write(s.stream, string(p))
	return len(p), nil
}

func envList(env map[string]string) []string {
	out := make([]string, 0, len(env))
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}

func (m *Manager) spawnLocked(e *entry) {
	cmd := exec.Command(e.spec.Command, e.spec.Args...)
	cmd.Dir = e.spec.Cwd
	cmd.Env = envList(e.spec.Env)
	cmd.Stdout = streamWriter{e.log, "stdout"}
	cmd.Stderr = streamWriter{e.log, "stderr"}
	// Grandchildren holding the output open don't keep the exit from being noticed.
	cmd.WaitDelay = 2 * time.Second
	appProcAttr(cmd)
	stdin, _ := cmd.StdinPipe()
	if err := cmd.Start(); err != nil {
		e.log.System("Could not start: " + err.Error())
		e.cmd, e.stdin = nil, nil
		// A failed start counts as a failure; decide after releasing nothing (still locked).
		m.onExitLocked(e, nil, 0)
		return
	}
	e.cmd, e.stdin = cmd, stdin
	e.exited = make(chan struct{})
	started := time.Now()
	pid := cmd.Process.Pid
	e.log.System(fmt.Sprintf("Started (pid %d)", pid))
	m.updateLocked(e, func(s *State) {
		s.State = "running"
		s.Pid = ptr(pid)
		s.StartedAt = ptr(started.UnixMilli())
		s.ExitCode = nil
	})
	exited := e.exited
	go func() {
		err := cmd.Wait()
		var code *int
		if cmd.ProcessState != nil {
			if c := cmd.ProcessState.ExitCode(); c >= 0 {
				code = ptr(c)
			}
		}
		m.mu.Lock()
		if e.stopRequested {
			// A stop we asked for is "Stopped" however the app went (taskkill /F looks like
			// exit code 1; apps often exit 1 on SIGTERM).
			e.log.System("Stopped")
			code = nil
		} else if code == nil {
			e.log.System("Stopped by " + signalName(cmd, err))
		} else {
			e.log.System(fmt.Sprintf("Exited with code %d", *code))
		}
		e.log.Flush()
		if e.cmd == cmd {
			m.onExitLocked(e, code, time.Since(started))
		}
		m.mu.Unlock()
		close(exited)
	}()
}

func signalName(cmd *exec.Cmd, err error) string {
	if cmd.ProcessState != nil {
		return cmd.ProcessState.String()
	}
	if err != nil {
		return err.Error()
	}
	return "a signal"
}

func (m *Manager) onExitLocked(e *entry, code *int, ranFor time.Duration) {
	e.cmd, e.stdin = nil, nil
	now := time.Now()
	if ranFor >= StableAfter {
		e.consecutive = 0
	}
	failed := code == nil || *code != 0
	if failed && !e.stopRequested {
		e.consecutive++
		kept := e.failureTimes[:0]
		for _, t := range append(e.failureTimes, now) {
			if now.Sub(t) < crashLoopWindow {
				kept = append(kept, t)
			}
		}
		e.failureTimes = kept
	}
	d := decide(e.spec.RestartPolicy, code, e.stopRequested, e.failureTimes, e.consecutive, now)
	if !d.Restart {
		if d.State == "crashed" && e.spec.RestartPolicy != "never" {
			e.log.System("Crashed repeatedly; not restarting it until it's started again")
		}
		m.updateLocked(e, func(s *State) { s.State = d.State; s.Pid = nil; s.ExitCode = code })
		return
	}
	e.log.System(fmt.Sprintf("Restarting in %ds", int(d.Delay.Round(time.Second)/time.Second)))
	m.updateLocked(e, func(s *State) { s.State = "starting"; s.Pid = nil; s.ExitCode = code })
	e.restartTimer = time.AfterFunc(d.Delay, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		if e.restartTimer == nil || e.stopRequested {
			return
		}
		e.restartTimer = nil
		m.updateLocked(e, func(s *State) { s.Restarts++ })
		m.spawnLocked(e)
	})
}

func (m *Manager) updateLocked(e *entry, patch func(*State)) {
	patch(&e.state)
	m.onState(e.state)
}

func within(ch <-chan struct{}, d time.Duration) bool {
	if ch == nil {
		return true
	}
	select {
	case <-ch:
		return true
	case <-time.After(d):
		return false
	}
}
