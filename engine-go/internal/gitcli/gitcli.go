// Package gitcli runs the computer's Git (ADR-0042): never through a shell, never asking for
// anything on a terminal (credentials come from the user's helpers or SSH agent, or the command
// fails), with paths taken literally and repository-configured fsmonitor commands off.
package gitcli

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tools"
)

// Result is a finished git command.
type Result struct {
	Code           int
	Stdout, Stderr string
}

// Error is a failed git command, with Git's message made plain.
type Error struct {
	Message string
	Result  Result
}

func (e *Error) Error() string { return e.Message }

// Options tune one command.
type Options struct {
	Timeout      time.Duration // default 60 s
	AllowFailure bool          // a non-zero exit is a Result, not an error
	MagicPaths   bool          // pathspec magic on (`stash --include-untracked` needs it)
}

// Git runs git with a base environment.
type Git struct {
	// Path finds git; empty means not installed.
	Path    func() string
	BaseEnv func() []string
}

// System finds git on the PATH or in a well-known folder.
func System(baseEnv func() []string) *Git {
	return &Git{Path: func() string { return tools.Find("git") }, BaseEnv: baseEnv}
}

// Available reports whether git is installed.
func (g *Git) Available() bool { return g.Path() != "" }

// Run runs git in cwd.
func (g *Git) Run(ctx context.Context, cwd string, args []string, opts Options) (Result, error) {
	git := g.Path()
	if git == "" {
		return Result{Code: -1}, errors.New("Git isn't installed on this computer")
	}
	timeout := opts.Timeout
	if timeout == 0 {
		timeout = time.Minute
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	literal := "1"
	if opts.MagicPaths {
		literal = "0"
	}
	sshCommand := os.Getenv("GIT_SSH_COMMAND")
	if sshCommand == "" {
		sshCommand = "ssh -o BatchMode=yes"
	}
	env := append(g.BaseEnv(),
		"GIT_TERMINAL_PROMPT=0", "GCM_INTERACTIVE=never", "GIT_ASKPASS=", "SSH_ASKPASS=",
		"GIT_SSH_COMMAND="+sshCommand, "GIT_LITERAL_PATHSPECS="+literal, "GIT_OPTIONAL_LOCKS=0", "LC_ALL=C")
	full := append([]string{"-c", "core.fsmonitor=false", "-c", "core.quotepath=off", "-c", "color.ui=false"}, args...)
	cmd := exec.CommandContext(ctx, git, full...)
	cmd.Dir = cwd
	cmd.Env = env
	hide(cmd)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err := cmd.Run()
	result := Result{Stdout: stdout.String(), Stderr: stderr.String()}
	var exit *exec.ExitError
	switch {
	case err == nil:
		return result, nil
	case ctx.Err() == context.DeadlineExceeded:
		result.Code = -1
		return result, &Error{Message: "git " + args[0] + " took too long", Result: result}
	case errors.As(err, &exit):
		result.Code = exit.ExitCode()
		if opts.AllowFailure {
			return result, nil
		}
		msg := result.Stderr
		if msg == "" {
			msg = err.Error()
		}
		return result, &Error{Message: Explain(msg), Result: result}
	default:
		result.Code = -1
		return result, &Error{Message: Explain(err.Error()), Result: result}
	}
}

var (
	signIn   = regexp.MustCompile(`(?i)terminal prompts disabled|could not read Username|Authentication failed|Permission denied \(publickey`)
	identity = regexp.MustCompile(`(?i)Please tell me who you are|empty ident name|unable to auto-detect email`)
	prefix   = regexp.MustCompile(`^(fatal|error): `)
	newline  = regexp.MustCompile(`\r?\n`)
)

// Explain is Git's own message, cleaned up, with plain advice for the usual problems.
func Explain(stderr string) string {
	var lines []string
	for _, l := range newline.Split(stderr, -1) {
		l = strings.TrimSpace(prefix.ReplaceAllString(l, ""))
		if l != "" && !strings.HasPrefix(l, "hint:") {
			lines = append(lines, l)
		}
	}
	text := strings.Join(lines, "\n")
	if signIn.MatchString(stderr) {
		return "Git couldn't sign in to the remote. Sign in on this computer (for GitHub, run \"gh auth login\" in a terminal) or set up an SSH key, then try again.\n\n" + text
	}
	if identity.MatchString(stderr) {
		return "Git needs your name and email for commits."
	}
	if text == "" {
		return "Git failed"
	}
	return text
}
