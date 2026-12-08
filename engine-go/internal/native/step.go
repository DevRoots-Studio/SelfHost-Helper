package native

import (
	"context"
	"fmt"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

// StepError is a failed install or build step.
type StepError struct {
	Message  string
	ExitCode *int
}

func (e *StepError) Error() string { return e.Message }

// lineWriter hands complete lines to log; the rest waits for more output.
type lineWriter struct {
	mu      *sync.Mutex // shared by a step's stdout and stderr: log is called one line at a time
	partial string
	stream  string
	log     func(line, stream string)
}

func (w *lineWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	lines := strings.Split(w.partial+string(p), "\n")
	w.partial = lines[len(lines)-1]
	for _, l := range lines[:len(lines)-1] {
		w.log(strings.TrimSuffix(l, "\r"), w.stream)
	}
	return len(p), nil
}

func (w *lineWriter) flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.partial != "" {
		w.log(w.partial, w.stream)
		w.partial = ""
	}
}

// RunStep runs one install/build step to completion (10-toolchain): an argument array, output
// streamed line by line, nothing waiting for input, cancelled with its whole process tree.
func RunStep(ctx context.Context, command string, args []string, cwd string, env map[string]string, log func(line, stream string)) error {
	if ctx.Err() != nil {
		return &StepError{Message: "Cancelled"}
	}
	cmd := exec.Command(command, args...)
	cmd.Dir = cwd
	// Nothing may wait for input; CI=1 also quiets progress bars in most tools.
	cmd.Env = envList(merge(env, map[string]string{"CI": "1", "npm_config_yes": "true", "GIT_TERMINAL_PROMPT": "0"}))
	var one sync.Mutex
	stdout := &lineWriter{mu: &one, stream: "stdout", log: log}
	stderr := &lineWriter{mu: &one, stream: "stderr", log: log}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	// A grandchild keeping the output open doesn't hold the step once the step itself exited.
	cmd.WaitDelay = 2 * time.Second
	stepProcAttr(cmd)
	if err := cmd.Start(); err != nil {
		return &StepError{Message: fmt.Sprintf("Couldn't run %s: %s", command, err)}
	}
	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			supervisor.SignalTree(cmd.Process.Pid, true)
		case <-done:
		}
	}()
	err := cmd.Wait()
	close(done)
	stdout.flush()
	stderr.flush()
	if ctx.Err() != nil {
		return &StepError{Message: "Cancelled"}
	}
	if err == nil {
		return nil
	}
	if cmd.ProcessState != nil {
		if code := cmd.ProcessState.ExitCode(); code >= 0 {
			if code == 0 {
				return nil // only the output outlived the step
			}
			return &StepError{Message: fmt.Sprintf("Exited with code %d", code), ExitCode: &code}
		}
	}
	return &StepError{Message: "Exited with code unknown"}
}

func envList(env map[string]string) []string {
	out := make([]string, 0, len(env))
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}
