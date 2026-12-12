// Package docker runs apps as containers (ADR-0012), through the docker command line (also
// Podman's, which takes the same commands): argument arrays only, nothing from a plan or a user
// ever passes through a shell (06-security). Databases are ready-made images (ADR-0053).
package docker

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

// ErrUnavailable is docker itself not being there.
var ErrUnavailable = errors.New("Docker isn't installed on this computer")

// CLI is the docker command.
type CLI struct {
	// Binary is the docker executable ("docker" when empty).
	Binary string
	// Env is the environment docker runs with (this process's when nil).
	Env func() []string
}

// Result is a finished docker command's output.
type Result struct {
	ExitCode       int
	Stdout, Stderr string
}

// Options are a command's timeout (60 s when zero) and values added to its environment, e.g.
// settings passed on with `--env KEY` so they never show in the process list.
type Options struct {
	Timeout time.Duration
	Env     map[string]string
}

// exitDrain is how long to wait for the rest of docker's output after it exits: something it
// started (a plugin, a credential helper) can keep the pipes open.
const exitDrain = time.Second

// Stream runs docker to the end, handing over its output line by line; the exit code.
func (c *CLI) Stream(ctx context.Context, args []string, onLine func(line, stream string), opts Options) (int, error) {
	timeout := opts.Timeout
	if timeout == 0 {
		timeout = 60 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	binary := c.Binary
	if binary == "" {
		binary = "docker"
	}
	cmd := exec.CommandContext(ctx, binary, args...)
	env := os.Environ()
	if c.Env != nil {
		env = c.Env()
	}
	for k, v := range opts.Env {
		env = append(env, k+"="+v)
	}
	cmd.Env = append(env, "DOCKER_CLI_HINTS=false", "BUILDKIT_PROGRESS=plain")
	cmd.WaitDelay = exitDrain
	hide(cmd)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return -1, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return -1, err
	}
	if err := cmd.Start(); err != nil {
		if errors.Is(err, exec.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
			return -1, ErrUnavailable
		}
		return -1, err
	}
	var mu sync.Mutex // one line at a time
	var wg sync.WaitGroup
	read := func(r io.Reader, stream string) {
		defer wg.Done()
		scanner := bufio.NewScanner(r)
		scanner.Buffer(make([]byte, 64*1024), 4*1024*1024)
		for scanner.Scan() {
			mu.Lock()
			onLine(strings.TrimSuffix(scanner.Text(), "\r"), stream)
			mu.Unlock()
		}
	}
	wg.Add(2)
	go read(stdout, "stdout")
	go read(stderr, "stderr")
	wg.Wait()
	err = cmd.Wait()
	if ctx.Err() != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return -1, fmt.Errorf("docker %s took too long", args[0])
		}
		return -1, fmt.Errorf("docker %s was cancelled", args[0])
	}
	if cmd.ProcessState != nil && cmd.ProcessState.ExitCode() >= 0 {
		return cmd.ProcessState.ExitCode(), nil
	}
	return -1, err
}

// Run runs docker to the end and collects its output.
func (c *CLI) Run(ctx context.Context, args []string, opts Options) (Result, error) {
	var out, errOut []string
	code, err := c.Stream(ctx, args, func(line, stream string) {
		if stream == "stdout" {
			out = append(out, line)
		} else {
			errOut = append(errOut, line)
		}
	}, opts)
	return Result{ExitCode: code, Stdout: strings.Join(out, "\n"), Stderr: strings.Join(errOut, "\n")}, err
}
