package automation

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
)

// Target is what a service's folder follows on its remote.
type Target struct {
	Top, Remote, Branch string // Top: the repository's top folder (services may share it)
}

// Problem is something worth showing the user as it is: the check worked, and found this.
type Problem struct{ Message string }

func (p *Problem) Error() string { return p.Message }

var credentials = regexp.MustCompile(`(?i)([a-z][\w+.-]*://)[^/@\s]+@`)

// redact keeps credentials in a URL (https://user:token@host) inside the engine.
func redact(text string) string { return credentials.ReplaceAllString(text, "$1") }

// Remote is the Git work behind push-to-deploy (ADR-0034), on the computer's own Git (ADR-0042):
// find what a folder follows, ask the remote for its newest commit without downloading, and
// bring new commits in only by fast-forwarding, never touching uncommitted changes.
type Remote struct{ Git *gitcli.Git }

func (r *Remote) run(top string, args []string, timeout time.Duration) (string, error) {
	res, err := r.Git.Run(context.Background(), top, args, gitcli.Options{Timeout: timeout})
	if err != nil {
		var ge *gitcli.Error
		if errors.As(err, &ge) {
			return "", &Problem{redact(ge.Message)}
		}
		return "", err
	}
	return res.Stdout, nil
}

func (r *Remote) try(cwd string, args ...string) (string, bool) {
	res, err := r.Git.Run(context.Background(), cwd, args, gitcli.Options{AllowFailure: true})
	if err != nil || res.Code != 0 {
		return "", false
	}
	return strings.TrimSpace(res.Stdout), true
}

// Target is the remote and branch a folder follows: branch on the current branch's remote (or
// "origin"), or with no branch set, the current branch's upstream.
func (r *Remote) Target(folder string, branch *string) (Target, error) {
	if r.Git == nil || !r.Git.Available() {
		return Target{}, &Problem{"Git isn't installed on this computer."}
	}
	top, ok := r.try(folder, "rev-parse", "--show-toplevel")
	if !ok || top == "" {
		return Target{}, &Problem{"This app's folder isn't a Git repository."}
	}
	top, _ = filepath.Abs(top)
	upstream, _ := r.try(folder, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}")
	remote, upBranch, parsed := SplitUpstream(upstream)
	if branch == nil {
		if !parsed {
			return Target{}, &Problem{"The current branch doesn't follow a branch on a remote. Push it, or choose the branch to follow."}
		}
		return Target{top, remote, upBranch}, nil
	}
	if !parsed {
		remotes, _ := r.try(folder, "remote")
		remote = ""
		for _, name := range strings.Fields(remotes) {
			if name == "origin" {
				remote = "origin"
				break
			}
			if remote == "" {
				remote = name
			}
		}
	}
	if remote == "" {
		return Target{}, &Problem{"This repository has no remote to follow. Add one first."}
	}
	return Target{top, remote, *branch}, nil
}

// RemoteHead is the newest commit on the remote branch (git ls-remote: only ref names travel).
func (r *Remote) RemoteHead(t Target) (string, error) {
	out, err := r.run(t.Top, []string{"ls-remote", "--heads", t.Remote, "refs/heads/" + t.Branch}, 2*time.Minute)
	if err != nil {
		return "", err
	}
	for _, line := range strings.Split(strings.ReplaceAll(out, "\r\n", "\n"), "\n") {
		if hash, ref, ok := strings.Cut(line, "\t"); ok && ref == "refs/heads/"+t.Branch && hash != "" {
			return hash, nil
		}
	}
	return "", &Problem{fmt.Sprintf("%s has no branch named %s.", t.Remote, t.Branch)}
}

// Head is the folder's commit ("" when there is none).
func (r *Remote) Head(top string) string {
	h, _ := r.try(top, "rev-parse", "-q", "--verify", "HEAD")
	return h
}

func (r *Remote) currentBranch(top string) string {
	b, _ := r.try(top, "symbolic-ref", "--short", "-q", "HEAD")
	return b
}

// Contains says whether commit is already in HEAD's history (false when it isn't here yet).
func (r *Remote) Contains(top, commit string) bool {
	res, err := r.Git.Run(context.Background(), top, []string{"merge-base", "--is-ancestor", commit, "HEAD"}, gitcli.Options{AllowFailure: true})
	return err == nil && res.Code == 0
}

// Fetch downloads the branch's commits without changing any files.
func (r *Remote) Fetch(t Target) error {
	_, err := r.run(t.Top, []string{"fetch", "--quiet", "--no-tags", t.Remote, t.Branch}, 10*time.Minute)
	return err
}

// Pending is how many commits `commit` has that HEAD doesn't, and its subject (after a fetch).
func (r *Remote) Pending(top, commit string) (*Pending, error) {
	out, err := r.run(top, []string{"rev-list", "--count", "HEAD.." + commit}, time.Minute)
	if err != nil {
		return nil, err
	}
	n, _ := strconv.Atoi(strings.TrimSpace(out))
	latest, err := r.Commit(top, commit)
	if err != nil {
		return nil, err
	}
	return &Pending{Count: n, Latest: latest}, nil
}

// Commit is a commit's hash and subject.
func (r *Remote) Commit(top, ref string) (contract.CommitRef, error) {
	out, err := r.run(top, []string{"log", "-1", "--format=%H%x00%s", ref, "--"}, time.Minute)
	if err != nil {
		return contract.CommitRef{}, err
	}
	hash, subject, _ := strings.Cut(strings.TrimSpace(out), "\x00")
	return contract.CommitRef{Commit: hash, Subject: subject}, nil
}

var (
	diverged    = regexp.MustCompile(`(?i)Not possible to fast-forward|non-fast-forward|diverg`)
	overwritten = regexp.MustCompile(`(?i)would be overwritten`)
)

// FastForward brings in the remote branch and returns the new HEAD. It refuses, with a Problem,
// when another branch is checked out, tracked files have changes, or the local branch has commits
// of its own: it never discards or merges anything.
func (r *Remote) FastForward(t Target) (contract.CommitRef, error) {
	current := r.currentBranch(t.Top)
	if current != t.Branch {
		if current != "" {
			return contract.CommitRef{}, &Problem{fmt.Sprintf("The app's folder is on branch %s, not %s. Switch to %s in the Git tab.", current, t.Branch, t.Branch)}
		}
		return contract.CommitRef{}, &Problem{fmt.Sprintf("The app's folder isn't on a branch. Switch to %s in the Git tab.", t.Branch)}
	}
	changes, err := r.run(t.Top, []string{"status", "--porcelain=v1", "--untracked-files=no"}, time.Minute)
	if err != nil {
		return contract.CommitRef{}, err
	}
	if changes = strings.TrimSpace(changes); changes != "" {
		files := len(strings.Split(strings.ReplaceAll(changes, "\r\n", "\n"), "\n"))
		what := fmt.Sprintf("%d changed files that aren't", files)
		if files == 1 {
			what = "a changed file that isn't"
		}
		return contract.CommitRef{}, &Problem{"The app's folder has " + what + " committed, so the new commits weren't pulled. Commit or discard the changes in the Git tab."}
	}
	res, err := r.Git.Run(context.Background(), t.Top, []string{"pull", "--ff-only", "--no-rebase", "--quiet", t.Remote, t.Branch},
		gitcli.Options{AllowFailure: true, Timeout: 10 * time.Minute})
	if err != nil {
		var ge *gitcli.Error
		if errors.As(err, &ge) {
			return contract.CommitRef{}, &Problem{redact(ge.Message)}
		}
		return contract.CommitRef{}, err
	}
	if res.Code != 0 {
		text := res.Stdout + "\n" + res.Stderr
		switch {
		case diverged.MatchString(text):
			return contract.CommitRef{}, &Problem{fmt.Sprintf("%s here has commits that aren't on %s/%s, so the new commits can't be pulled without a merge. Merge or push in the Git tab.", t.Branch, t.Remote, t.Branch)}
		case overwritten.MatchString(text):
			return contract.CommitRef{}, &Problem{"Files in the app's folder that Git doesn't track would be overwritten by the new commits. Move them or add them to Git.\n\n" + redact(gitcli.Explain(text))}
		}
		return contract.CommitRef{}, &Problem{redact(gitcli.Explain(text))}
	}
	return r.Commit(t.Top, "HEAD")
}

// Pending is commits waiting for approval (notify mode).
type Pending struct {
	Count  int                `json:"count"`
	Latest contract.CommitRef `json:"latest"`
}
