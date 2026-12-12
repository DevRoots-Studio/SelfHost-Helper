package domains

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sync"
	"time"
)

const keepLines = 400

var backoff = []time.Duration{2 * time.Second, 5 * time.Second, 15 * time.Second}

// Caddy runs Caddy with the engine's configuration file (ADR-0052): started when there are
// domains, restarted when they change (its admin API is off), stopped when there are none.
// Crashes are retried a few times; a port it may not use is reported, not retried.
type Caddy struct {
	DataDir    string
	Executable func(ctx context.Context) (string, error)
	OnChange   func()

	applying sync.Mutex // one apply at a time

	mu      sync.Mutex
	config  any
	state   string
	err     *string
	log     []LogEntry
	attempt int
	gen     int // bumped by every apply: a retry planned before it is dropped
	retry   *time.Timer
	child   *child
}

type child struct {
	cmd  *exec.Cmd
	done chan struct{}
}

// State is Caddy's state (off, installing, starting, running or failed) and its error.
func (c *Caddy) State() (string, *string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.state == "" {
		return "off", nil
	}
	return c.state, c.err
}

// Log is Caddy's recent log entries, oldest first.
func (c *Caddy) Log() []LogEntry {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]LogEntry(nil), c.log...)
}

func (c *Caddy) set(state string, err *string) {
	c.mu.Lock()
	c.state, c.err = state, err
	c.mu.Unlock()
	c.changed()
}

func (c *Caddy) changed() {
	if c.OnChange != nil {
		c.OnChange()
	}
}

// Apply runs Caddy with this configuration (restarting it if it runs), or stops it with nil.
func (c *Caddy) Apply(ctx context.Context, config any) {
	c.applying.Lock()
	defer c.applying.Unlock()
	c.mu.Lock()
	c.config, c.attempt = config, 0
	c.gen++
	if c.retry != nil {
		c.retry.Stop()
		c.retry = nil
	}
	c.mu.Unlock()
	c.stop()
	if config == nil {
		c.set("off", nil)
		return
	}
	c.start(ctx)
}

// Shutdown stops Caddy for good.
func (c *Caddy) Shutdown() {
	c.applying.Lock()
	defer c.applying.Unlock()
	c.mu.Lock()
	c.config = nil
	c.gen++
	if c.retry != nil {
		c.retry.Stop()
		c.retry = nil
	}
	c.mu.Unlock()
	c.stop()
}

var bindError = regexp.MustCompile(`(?i)permission denied|address already in use|only one usage`)

func (c *Caddy) start(ctx context.Context) {
	dir := filepath.Join(c.DataDir, "caddy")
	file := filepath.Join(dir, "caddy.json")
	c.mu.Lock()
	raw, err := json.MarshalIndent(c.config, "", "  ")
	c.mu.Unlock()
	if err == nil {
		err = os.MkdirAll(dir, 0o700)
	}
	if err == nil {
		err = os.WriteFile(file, raw, 0o600)
	}
	if err != nil {
		c.set("failed", ptr("Couldn't write Caddy's configuration: "+err.Error()))
		return
	}
	c.set("installing", nil)
	exe, err := c.Executable(ctx)
	if err != nil {
		c.set("failed", ptr("Couldn't get Caddy: "+err.Error()))
		return
	}
	c.set("starting", nil)
	cmd := exec.Command(exe, "run", "--config", file)
	cmd.Dir = dir
	// Caddy keeps its own state (autosaved config) here, not in the user's home.
	cmd.Env = append(os.Environ(), "XDG_CONFIG_HOME="+filepath.Join(dir, "config"), "XDG_DATA_HOME="+filepath.Join(dir, "data"))
	hide(cmd)
	stdout, err1 := cmd.StdoutPipe()
	stderr, err2 := cmd.StderrPipe()
	if err1 != nil || err2 != nil {
		c.set("failed", ptr(fmt.Sprint(err1, err2)))
		return
	}
	if err := cmd.Start(); err != nil {
		c.set("failed", ptr(err.Error()))
		return
	}
	ch := &child{cmd: cmd, done: make(chan struct{})}
	c.mu.Lock()
	c.child = ch
	c.mu.Unlock()
	var lastError string
	var readers sync.WaitGroup
	read := func(stream io.Reader) {
		defer readers.Done()
		lines := bufio.NewScanner(stream)
		lines.Buffer(make([]byte, 64*1024), 1024*1024)
		for lines.Scan() {
			line := lines.Text()
			var e LogEntry
			if json.Unmarshal([]byte(line), &e) != nil {
				e = LogEntry{Level: "info", Msg: line}
			}
			c.mu.Lock()
			c.log = append(c.log, e)
			if len(c.log) > keepLines {
				c.log = append([]LogEntry(nil), c.log[len(c.log)-keepLines:]...)
			}
			if e.Level == "error" || e.Level == "fatal" {
				lastError = e.Error
				if lastError == "" {
					lastError = e.Msg
				}
				if lastError == "" {
					lastError = line
				}
			}
			current := c.child == ch
			ready := e.Msg == "serving initial configuration" && current
			if ready {
				c.attempt = 0
			}
			c.mu.Unlock()
			if ready {
				c.set("running", nil)
			} else {
				c.changed()
			}
		}
	}
	readers.Add(2)
	go read(stdout)
	go read(stderr)
	go func() {
		readers.Wait()
		waitErr := cmd.Wait()
		close(ch.done)
		c.mu.Lock()
		if c.child != ch { // stopped on purpose
			c.mu.Unlock()
			return
		}
		c.child = nil
		last := lastError
		if last == "" {
			last = fmt.Sprintf("Caddy stopped (exit code %d).", cmd.ProcessState.ExitCode())
			if waitErr != nil && cmd.ProcessState == nil {
				last = waitErr.Error()
			}
		}
		reason := Explain(last)
		retry := c.config != nil && !bindError.MatchString(lastError) && c.attempt < len(backoff)
		if retry {
			wait := backoff[c.attempt]
			c.attempt++
			gen := c.gen
			c.retry = time.AfterFunc(wait, func() { c.retryAfterCrash(gen) })
		}
		c.mu.Unlock()
		c.set("failed", &reason)
	}()
}

// retryAfterCrash starts Caddy again, unless something else was applied meanwhile. The attempt
// count carries on, so a Caddy that keeps crashing is tried three more times, not forever.
func (c *Caddy) retryAfterCrash(gen int) {
	c.applying.Lock()
	defer c.applying.Unlock()
	c.mu.Lock()
	current := c.gen == gen && c.config != nil && c.child == nil
	c.mu.Unlock()
	if current {
		c.start(context.Background())
	}
}

func (c *Caddy) stop() {
	c.mu.Lock()
	ch := c.child
	c.child = nil
	c.mu.Unlock()
	if ch == nil {
		return
	}
	select {
	case <-ch.done:
		return
	default:
	}
	terminate(ch.cmd)
	select {
	case <-ch.done:
	case <-time.After(5 * time.Second):
		_ = ch.cmd.Process.Kill()
		<-ch.done
	}
}

var listenPort = regexp.MustCompile(`listen tcp [^:]*:(\d+)`)

// Explain is Caddy's error, with what to do about the usual ones.
func Explain(err string) string {
	m := listenPort.FindStringSubmatch(err)
	if m == nil {
		return err
	}
	port := m[1]
	switch {
	case regexp.MustCompile(`(?i)permission denied`).MatchString(err):
		if runtime.GOOS == "linux" {
			return "This computer doesn't let the engine use port " + port + ". Use ports above 1024 in Settings → Domains (and forward 80 and 443 to them on your router), or allow it: sudo setcap cap_net_bind_service=+ep on the engine's Caddy."
		}
		return "This computer doesn't let the engine use port " + port + ". Use ports above 1024 in Settings → Domains and forward 80 and 443 to them on your router."
	case regexp.MustCompile(`(?i)address already in use|only one usage`).MatchString(err):
		return "Another program already uses port " + port + ". Stop it, or choose other ports in Settings → Domains."
	}
	return err
}
