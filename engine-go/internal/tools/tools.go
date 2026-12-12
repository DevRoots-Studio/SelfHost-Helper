// Package tools finds and runs the computer's tools (ADR-0015, 10-toolchain): argument arrays
// only and no shell, so user input can never become a command; a timeout and capped output.
package tools

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

// WellKnownDirs are folders tools are commonly installed to but that may be missing from the
// engine's PATH: a program started at login often gets a reduced one.
func WellKnownDirs() []string {
	home, _ := os.UserHomeDir()
	if runtime.GOOS == "windows" {
		env := func(k, def string) string {
			if v := os.Getenv(k); v != "" {
				return v
			}
			return def
		}
		programFiles := env("ProgramFiles", `C:\Program Files`)
		local := env("LOCALAPPDATA", filepath.Join(home, "AppData", "Local"))
		roaming := env("APPDATA", filepath.Join(home, "AppData", "Roaming"))
		return []string{
			filepath.Join(programFiles, "Git", "cmd"),
			filepath.Join(programFiles, "GitHub CLI"),
			filepath.Join(programFiles, "Docker", "Docker", "resources", "bin"),
			filepath.Join(programFiles, "nodejs"),
			filepath.Join(programFiles, "Tailscale"),
			filepath.Join(local, "Microsoft", "WinGet", "Links"),
			filepath.Join(local, "pnpm"),
			filepath.Join(roaming, "npm"),
			filepath.Join(home, ".bun", "bin"),
			filepath.Join(home, "scoop", "shims"),
		}
	}
	common := []string{"/usr/local/bin", "/usr/bin", "/bin", filepath.Join(home, ".local", "bin"),
		filepath.Join(home, ".bun", "bin"), filepath.Join(home, ".local", "share", "pnpm")}
	if runtime.GOOS == "darwin" {
		return append(append([]string{"/opt/homebrew/bin"}, common...),
			"/Applications/Docker.app/Contents/Resources/bin", "/Applications/Tailscale.app/Contents/MacOS")
	}
	return append(common, "/snap/bin", "/home/linuxbrew/.linuxbrew/bin")
}

func isFile(file string) bool {
	st, err := os.Stat(file)
	return err == nil && st.Mode().IsRegular()
}

// Find is the absolute path of an executable on the PATH or in a well-known folder, or "".
func Find(name string) string {
	sep, pathVar := ":", os.Getenv("PATH")
	extensions := []string{""}
	if runtime.GOOS == "windows" {
		sep = ";"
		if v := os.Getenv("Path"); v != "" {
			pathVar = v
		}
		ext := os.Getenv("PATHEXT")
		if ext == "" {
			ext = ".COM;.EXE;.BAT;.CMD"
		}
		// Windows runs only files with an executable extension; a bare name is never one.
		extensions = nil
		for _, e := range strings.Split(ext, ";") {
			if e != "" {
				extensions = append(extensions, strings.ToLower(e))
			}
		}
	}
	seen := map[string]bool{}
	for _, raw := range append(strings.Split(pathVar, sep), WellKnownDirs()...) {
		dir := strings.TrimSuffix(strings.TrimPrefix(raw, `"`), `"`)
		key := dir
		if runtime.GOOS == "windows" {
			key = strings.ToLower(dir)
		}
		if dir == "" || seen[key] {
			continue
		}
		seen[key] = true
		for _, ext := range extensions {
			file := filepath.Join(dir, name+ext)
			if isFile(file) && (runtime.GOOS == "windows" || executable(file)) {
				return file
			}
		}
	}
	return ""
}

func executable(file string) bool {
	st, err := os.Stat(file)
	return err == nil && st.Mode().Perm()&0o111 != 0
}

// NonInteractive is added to every tool's environment: nothing a tool asks for can be
// answered, so it fails fast instead of hanging.
var NonInteractive = []string{"GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never", "GH_PROMPT_DISABLED=1",
	"GH_NO_UPDATE_NOTIFIER=1", "DOCKER_CLI_HINTS=false", "NO_COLOR=1"}

// Result is a finished tool.
type Result struct {
	ExitCode       int
	Stdout, Stderr string
	Truncated      bool
}

// Options tune one run.
type Options struct {
	Dir       string
	Env       []string // added to the engine's environment and NonInteractive
	Timeout   time.Duration
	MaxOutput int // per stream (default 1 MiB)
}

// cmdUnsafe are characters cmd.exe treats specially; batch files can't receive them safely.
var cmdUnsafe = regexp.MustCompile("[\"%!^&|<>\r\n]")

type capped struct {
	buf       bytes.Buffer
	max       int
	truncated bool
}

func (c *capped) Write(p []byte) (int, error) {
	room := c.max - c.buf.Len()
	if room <= 0 {
		c.truncated = c.truncated || len(p) > 0
		return len(p), nil
	}
	if len(p) > room {
		c.truncated = true
		c.buf.Write(p[:room])
		return len(p), nil
	}
	c.buf.Write(p)
	return len(p), nil
}

// Run runs a tool and waits for it. A non-zero exit is a Result; failing to start, or the
// timeout, is an error.
func Run(ctx context.Context, file string, args []string, opts Options) (Result, error) {
	timeout := opts.Timeout
	if timeout == 0 {
		timeout = 30 * time.Second
	}
	max := opts.MaxOutput
	if max == 0 {
		max = 1 << 20
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd, err := command(ctx, file, args)
	if err != nil {
		return Result{}, err
	}
	cmd.Dir = opts.Dir
	cmd.Env = append(append(os.Environ(), NonInteractive...), opts.Env...)
	cmd.WaitDelay = 2 * time.Second
	stdout, stderr := &capped{max: max}, &capped{max: max}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	err = cmd.Run()
	result := Result{Stdout: stdout.buf.String(), Stderr: stderr.buf.String(), Truncated: stdout.truncated || stderr.truncated}
	var exit *exec.ExitError
	switch {
	case ctx.Err() == context.DeadlineExceeded:
		return result, fmt.Errorf("%s took longer than %d ms", filepath.Base(file), timeout.Milliseconds())
	case err == nil:
		return result, nil
	case errors.As(err, &exit):
		result.ExitCode = exit.ExitCode()
		return result, nil
	default:
		return result, fmt.Errorf("couldn't run %s: %w", filepath.Base(file), err)
	}
}

// ClassifyOutput says what kind of failure a tool's output describes.
func ClassifyOutput(text string) string {
	switch {
	case authRequired.MatchString(text):
		return "auth-required"
	case network.MatchString(text):
		return "network"
	case permission.MatchString(text):
		return "permission"
	}
	return ""
}

var (
	authRequired = regexp.MustCompile(`(?i)not logged in|log ?in|authenticat|credentials|unauthori[sz]ed|\b401\b|\b403\b`)
	network      = regexp.MustCompile(`(?i)could not resolve|network|timed? ?out|connection refused|ENOTFOUND|ECONNREFUSED`)
	permission   = regexp.MustCompile(`(?i)permission denied|access is denied|EACCES|EPERM`)
)
