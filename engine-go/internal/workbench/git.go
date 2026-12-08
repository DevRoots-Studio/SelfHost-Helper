package workbench

import (
	"bytes"
	"context"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

const (
	maxDiffBytes = 1024 * 1024 // a bigger diff is cut, with Truncated set
	maxGitFiles  = 5000        // more changed files aren't listed (a missing .gitignore, usually)
)

// Repo is the repository an app's folder is in.
type Repo struct {
	Top, GitDir string
	AppPath     string // the app's folder inside it, "/"-separated ("" at the top)
}

// Identity is who commits are made as.
type Identity struct {
	Name  string `json:"name"`
	Email string `json:"email"`
}

// Remote is a configured remote, credentials taken out of its URL.
type Remote struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

// GitStatus is the state of an app's repository.
type GitStatus struct {
	Available bool      `json:"available"`
	Repo      bool      `json:"repo"`
	AppPath   string    `json:"appPath"`
	Branch    *string   `json:"branch"`
	Head      *string   `json:"head"`
	Upstream  *string   `json:"upstream"`
	Ahead     int       `json:"ahead"`
	Behind    int       `json:"behind"`
	Files     []GitFile `json:"files"`
	Operation *string   `json:"operation"`
	Identity  *Identity `json:"identity"`
	Remotes   []Remote  `json:"remotes"`
}

// GitDiff is one file's (or one stash's) changes.
type GitDiff struct {
	Path      string `json:"path"`
	Diff      string `json:"diff"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
}

// Sync is what a fetch, pull or push printed.
type Sync struct {
	Output string `json:"output"`
}

// Git is Git for an app's folder (16-v0-feature-parity "Git", ADR-0042), with the computer's
// own git: never through a shell, never asking for anything on a terminal.
type Git struct {
	*Service
	Git *gitcli.Git

	mu     sync.Mutex
	queues map[string]*sync.Mutex
}

func noRepo(available bool) GitStatus {
	return GitStatus{Available: available, Files: []GitFile{}, Remotes: []Remote{}}
}

// gitFail turns a failed git command into the API's BAD_REQUEST.
func gitFail(err error) error {
	var ge *gitcli.Error
	if errors.As(err, &ge) {
		return fail("BAD_REQUEST", ge.Message)
	}
	return err
}

func explainOutput(text string) string { return redactText(gitcli.Explain(text)) }

var noIdentity = regexp.MustCompile(`(?i)Please tell me who you are|empty ident|unable to auto-detect email`)

func (g *Git) run(ctx context.Context, repo *Repo, args []string, opts gitcli.Options) (gitcli.Result, error) {
	r, err := g.Git.Run(ctx, repo.Top, args, opts)
	return r, gitFail(err)
}

// queued runs writes to one repository one at a time: Git's index lock allows no more.
func (g *Git) queued(repo *Repo, work func() error) error {
	g.mu.Lock()
	if g.queues == nil {
		g.queues = map[string]*sync.Mutex{}
	}
	q := g.queues[repo.Top]
	if q == nil {
		q = &sync.Mutex{}
		g.queues[repo.Top] = q
	}
	g.mu.Unlock()
	q.Lock()
	defer q.Unlock()
	return work()
}

// find is the repository a folder is in. Git says where the app sits in it itself: comparing
// paths would trip over Windows' short names (RUNNER~1) and symlinked folders.
func (g *Git) find(ctx context.Context, root string) *Repo {
	r, err := g.Git.Run(ctx, root, []string{"rev-parse", "--show-toplevel", "--absolute-git-dir", "--show-prefix"}, gitcli.Options{AllowFailure: true})
	if err != nil || r.Code != 0 {
		return nil
	}
	lines := regexp.MustCompile(`\r?\n`).Split(strings.TrimRight(strings.TrimSuffix(r.Stdout, "\n"), "\r"), -1)
	if len(lines) < 2 || lines[0] == "" || lines[1] == "" {
		return nil
	}
	prefix := ""
	if len(lines) > 2 {
		prefix = strings.TrimRight(strings.TrimSpace(lines[2]), "/")
	}
	top, _ := filepath.Abs(filepath.FromSlash(lines[0]))
	gitDir, _ := filepath.Abs(filepath.FromSlash(lines[1]))
	return &Repo{Top: top, GitDir: gitDir, AppPath: prefix}
}

func (g *Git) repo(ctx context.Context, c projects.Caller, id string) (*db.ServiceRow, *Repo, error) {
	row, root, err := g.app(ctx, c, id)
	if err != nil {
		return nil, nil, err
	}
	if !g.Git.Available() {
		return nil, nil, fail("PRECONDITION_FAILED", "Git isn't installed on this computer")
	}
	repo := g.find(ctx, root)
	if repo == nil {
		return nil, nil, fail("PRECONDITION_FAILED", "This app isn't in a Git repository")
	}
	return row, repo, nil
}

// operationIn is an operation that stopped part way, from the files Git leaves in its folder.
func operationIn(gitDir string) *string {
	has := func(name string) bool { return exists(filepath.Join(gitDir, name)) }
	switch {
	case has("rebase-merge") || has("rebase-apply"):
		return ptr("rebase")
	case has("MERGE_HEAD"):
		return ptr("merge")
	case has("CHERRY_PICK_HEAD"):
		return ptr("cherry-pick")
	case has("REVERT_HEAD"):
		return ptr("revert")
	}
	return nil
}

var remoteLine = regexp.MustCompile(`^(\S+)\s+(\S+)\s+\(fetch\)$`)

func (g *Git) statusOf(ctx context.Context, root string) (GitStatus, error) {
	if !g.Git.Available() {
		return noRepo(false), nil
	}
	repo := g.find(ctx, root)
	if repo == nil {
		return noRepo(true), nil
	}
	var (
		wg                          sync.WaitGroup
		status, name, email, remote gitcli.Result
		statusErr                   error
	)
	wg.Add(4)
	go func() {
		defer wg.Done()
		status, statusErr = g.run(ctx, repo, []string{"status", "--porcelain=v2", "--branch", "-z"}, gitcli.Options{})
	}()
	optional := func(out *gitcli.Result, args ...string) {
		defer wg.Done()
		*out, _ = g.Git.Run(ctx, repo.Top, args, gitcli.Options{AllowFailure: true})
	}
	go optional(&name, "config", "user.name")
	go optional(&email, "config", "user.email")
	go optional(&remote, "remote", "-v")
	wg.Wait()
	if statusErr != nil {
		return GitStatus{}, statusErr
	}
	p := parseStatus(status.Stdout)
	files := p.files
	if len(files) > maxGitFiles {
		files = files[:maxGitFiles]
	}
	if files == nil {
		files = []GitFile{}
	}
	out := GitStatus{Available: true, Repo: true, AppPath: repo.AppPath, Branch: p.branch, Head: p.head, Upstream: p.upstream,
		Ahead: p.ahead, Behind: p.behind, Files: files, Operation: operationIn(repo.GitDir), Remotes: []Remote{}}
	if n, e := strings.TrimSpace(name.Stdout), strings.TrimSpace(email.Stdout); n != "" && e != "" {
		out.Identity = &Identity{n, e}
	}
	seen := map[string]int{}
	for _, l := range strings.Split(remote.Stdout, "\n") {
		if m := remoteLine.FindStringSubmatch(strings.TrimSpace(l)); m != nil {
			r := Remote{m[1], RedactURL(m[2])}
			if i, ok := seen[r.Name]; ok {
				out.Remotes[i] = r
			} else {
				seen[r.Name] = len(out.Remotes)
				out.Remotes = append(out.Remotes, r)
			}
		}
	}
	return out, nil
}

// Status is the state of an app's repository (or that it has none, or there's no Git).
func (g *Git) Status(ctx context.Context, c projects.Caller, id string) (GitStatus, error) {
	_, root, err := g.app(ctx, c, id)
	if err != nil {
		return GitStatus{}, err
	}
	return g.statusOf(ctx, root)
}

// inside is a path the user named, which must stay inside the repository.
func inside(repo *Repo, file string) (string, error) {
	abs := filepath.Join(repo.Top, filepath.FromSlash(file))
	rel, err := filepath.Rel(repo.Top, abs)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return "", fail("BAD_REQUEST", "Path must stay inside the repository")
	}
	return abs, nil
}

// Diff is one file's changes: staged ones, or those in the folder (a new file in full).
func (g *Git) Diff(ctx context.Context, c projects.Caller, id, file string, staged bool) (GitDiff, error) {
	_, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return GitDiff{}, err
	}
	abs, err := inside(repo, file)
	if err != nil {
		return GitDiff{}, err
	}
	st, err := g.run(ctx, repo, []string{"status", "--porcelain=v2", "-z", "--", file}, gitcli.Options{})
	if err != nil {
		return GitDiff{}, err
	}
	if !staged {
		for _, f := range parseStatus(st.Stdout).files {
			if (f.Path == file || f.Path == file+"/") && f.Unstaged != nil && *f.Unstaged == "untracked" {
				return newFileDiff(file, abs), nil
			}
		}
	}
	args := []string{"diff", "--no-ext-diff", "--no-textconv"}
	if staged {
		args = append(args, "--cached")
	}
	out, err := g.run(ctx, repo, append(args, "--", file), gitcli.Options{})
	if err != nil {
		return GitDiff{}, err
	}
	return cut(file, out.Stdout), nil
}

var (
	binaryDiff = regexp.MustCompile(`(?m)^Binary files .* differ$`)
	hunk       = regexp.MustCompile(`(?m)^@@`)
	lineBreak  = regexp.MustCompile(`\r?\n`)
)

func cut(file, out string) GitDiff {
	binary := binaryDiff.MatchString(out) && !hunk.MatchString(out)
	if len(out) <= maxDiffBytes {
		return GitDiff{Path: file, Diff: out, Binary: binary}
	}
	text := strings.ToValidUTF8(out[:maxDiffBytes], "")
	if i := strings.LastIndex(text, "\n"); i >= 0 {
		text = text[:i]
	}
	return GitDiff{Path: file, Diff: text, Binary: binary, Truncated: true}
}

// newFileDiff shows an untracked file as all added (or a folder as its listing).
func newFileDiff(file, abs string) GitDiff {
	info, err := os.Stat(abs)
	if err != nil {
		return GitDiff{Path: file}
	}
	if info.IsDir() {
		entries, _ := os.ReadDir(abs)
		lines := []string{}
		for i, e := range entries {
			if i == 500 {
				break
			}
			lines = append(lines, "+"+e.Name())
		}
		return GitDiff{Path: file, Diff: "new folder " + file + "\n" + strings.Join(lines, "\n")}
	}
	f, err := os.Open(abs)
	if err != nil {
		return GitDiff{Path: file}
	}
	defer f.Close()
	buf := make([]byte, min(info.Size(), maxDiffBytes))
	n, _ := f.Read(buf)
	buf = buf[:n]
	if bytes.IndexByte(buf, 0) >= 0 {
		return GitDiff{Path: file, Binary: true}
	}
	text := string(buf)
	if !utf8.ValidString(text) {
		text = strings.ToValidUTF8(text, "�")
	}
	lines := lineBreak.Split(text, -1)
	if len(lines) > 0 && lines[len(lines)-1] == "" {
		lines = lines[:len(lines)-1]
	}
	parts := []string{"--- /dev/null", "+++ b/" + file, "@@ -0,0 +1," + itoa(len(lines)) + " @@"}
	for _, l := range lines {
		parts = append(parts, "+"+l)
	}
	return GitDiff{Path: file, Diff: strings.Join(parts, "\n"), Truncated: info.Size() > maxDiffBytes}
}

// Log is a page of the history.
func (g *Git) Log(ctx context.Context, c projects.Caller, id string, limit, skip int) ([]GitCommit, bool, error) {
	_, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return nil, false, err
	}
	r, err := g.run(ctx, repo, []string{"log", "--format=" + logFormat, "--max-count=" + itoa(limit+1), "--skip=" + itoa(skip)}, gitcli.Options{AllowFailure: true})
	if err != nil {
		return nil, false, err
	}
	// A new repository has no commits yet: an empty history, not an error.
	commits := []GitCommit{}
	if r.Code == 0 {
		commits = parseLog(r.Stdout)
	}
	if len(commits) > limit {
		return commits[:limit], true, nil
	}
	return commits, false, nil
}

func (g *Git) branches(ctx context.Context, repo *Repo) (GitBranches, error) {
	local, err := g.run(ctx, repo, []string{"for-each-ref", "--format=" + branchFormat, "refs/heads"}, gitcli.Options{})
	if err != nil {
		return GitBranches{}, err
	}
	remote, err := g.run(ctx, repo, []string{"for-each-ref", "--format=%(refname:short)", "refs/remotes"}, gitcli.Options{})
	if err != nil {
		return GitBranches{}, err
	}
	return parseBranches(local.Stdout, remote.Stdout), nil
}

// Branches is the local and remote branches.
func (g *Git) Branches(ctx context.Context, c projects.Caller, id string) (GitBranches, error) {
	_, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return GitBranches{}, err
	}
	return g.branches(ctx, repo)
}

// Init makes the app's folder a repository, on main.
func (g *Git) Init(ctx context.Context, c projects.Caller, id string) (GitStatus, error) {
	row, root, err := g.app(ctx, c, id)
	if err != nil {
		return GitStatus{}, err
	}
	if !g.Git.Available() {
		return GitStatus{}, fail("BAD_REQUEST", "Git isn't installed on this computer")
	}
	if g.find(ctx, root) != nil {
		return GitStatus{}, fail("CONFLICT", "This app is already in a Git repository")
	}
	for _, args := range [][]string{{"init", "-q"}, {"symbolic-ref", "HEAD", "refs/heads/main"}} {
		if _, err := g.Git.Run(ctx, root, args, gitcli.Options{}); err != nil {
			return GitStatus{}, gitFail(err)
		}
	}
	if err := g.audit(ctx, c, "git.init", row.ID, map[string]any{}); err != nil {
		return GitStatus{}, err
	}
	return g.statusOf(ctx, root)
}

// write runs one change in the repository's queue, audits it and answers the new status.
func (g *Git) write(ctx context.Context, c projects.Caller, id, action string, meta map[string]any, work func(*Repo) error) (GitStatus, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return GitStatus{}, err
	}
	if err := g.queued(repo, func() error { return work(repo) }); err != nil {
		return GitStatus{}, err
	}
	if meta == nil {
		meta = map[string]any{}
	}
	if err := g.audit(ctx, c, action, row.ID, meta); err != nil {
		return GitStatus{}, err
	}
	root, _ := filepath.Abs(row.Source.Path)
	return g.statusOf(ctx, root)
}

func orAll(paths []string) []string {
	if len(paths) == 0 {
		return []string{"."}
	}
	return paths
}

// Stage stages files; no paths stages everything.
func (g *Git) Stage(ctx context.Context, c projects.Caller, id string, paths []string) (GitStatus, error) {
	return g.write(ctx, c, id, "git.stage", nil, func(repo *Repo) error {
		_, err := g.run(ctx, repo, append([]string{"add", "-A", "--"}, orAll(paths)...), gitcli.Options{})
		return err
	})
}

func (g *Git) hasHead(ctx context.Context, repo *Repo) bool {
	r, err := g.run(ctx, repo, []string{"rev-parse", "-q", "--verify", "HEAD"}, gitcli.Options{AllowFailure: true})
	return err == nil && r.Code == 0
}

// Unstage takes files out of the index, keeping the changes.
func (g *Git) Unstage(ctx context.Context, c projects.Caller, id string, paths []string) (GitStatus, error) {
	return g.write(ctx, c, id, "git.unstage", nil, func(repo *Repo) error {
		args := append([]string{"reset", "-q", "--"}, orAll(paths)...)
		if !g.hasHead(ctx, repo) {
			// Before the first commit there's no HEAD to reset to.
			args = append([]string{"rm", "--cached", "-r", "-q", "--ignore-unmatch", "--"}, orAll(paths)...)
		}
		_, err := g.run(ctx, repo, args, gitcli.Options{})
		return err
	})
}

// Discard throws changes away; new (untracked) files are deleted.
func (g *Git) Discard(ctx context.Context, c projects.Caller, id string, paths []string) (GitStatus, error) {
	return g.write(ctx, c, id, "git.discard", map[string]any{"paths": paths[:min(50, len(paths))]}, func(repo *Repo) error {
		for _, p := range paths {
			if _, err := inside(repo, p); err != nil {
				return err
			}
		}
		st, err := g.run(ctx, repo, append([]string{"status", "--porcelain=v2", "-z", "--"}, paths...), gitcli.Options{})
		if err != nil {
			return err
		}
		files := parseStatus(st.Stdout).files
		isUntracked := func(p string) bool {
			for _, f := range files {
				if f.Unstaged != nil && *f.Unstaged == "untracked" && (f.Path == p || f.Path == p+"/") {
					return true
				}
			}
			return false
		}
		var untracked, tracked []string
		for _, p := range paths {
			if isUntracked(p) {
				untracked = append(untracked, p)
			} else {
				tracked = append(tracked, p)
			}
		}
		if len(untracked) > 0 {
			if _, err := g.run(ctx, repo, append([]string{"clean", "-f", "-d", "-q", "--"}, untracked...), gitcli.Options{}); err != nil {
				return err
			}
		}
		if len(tracked) > 0 {
			_, err = g.run(ctx, repo, append([]string{"checkout", "-q", "--"}, tracked...), gitcli.Options{})
		}
		return err
	})
}

var nothingStaged = regexp.MustCompile(`(?i)nothing (added )?to commit|no changes added to commit`)

// Commit commits what's staged, as the identity that was set (never one guessed).
func (g *Git) Commit(ctx context.Context, c projects.Caller, id, message string, amend bool) (GitCommit, GitStatus, error) {
	var commit GitCommit
	status, err := g.write(ctx, c, id, "git.commit", nil, func(repo *Repo) error {
		args := []string{"-c", "user.useConfigOnly=true", "commit", "-q", "--cleanup=strip", "-m", message}
		if amend {
			args = append(args, "--amend")
		}
		r, err := g.run(ctx, repo, args, gitcli.Options{AllowFailure: true, Timeout: 2 * time.Minute})
		if err != nil {
			return err
		}
		if r.Code != 0 {
			text := r.Stdout + "\n" + r.Stderr
			switch {
			case noIdentity.MatchString(text):
				return fail("PRECONDITION_FAILED", "Git needs your name and email for commits.")
			case nothingStaged.MatchString(text):
				return fail("BAD_REQUEST", "Nothing is staged to commit.")
			}
			return fail("BAD_REQUEST", explainOutput(text))
		}
		out, err := g.run(ctx, repo, []string{"log", "--format=" + logFormat, "-n", "1"}, gitcli.Options{})
		if err != nil {
			return err
		}
		if log := parseLog(out.Stdout); len(log) > 0 {
			commit = log[0]
		}
		return nil
	})
	return commit, status, err
}

// SetIdentity sets who commits are made as, for this repository only.
func (g *Git) SetIdentity(ctx context.Context, c projects.Caller, id, name, email string) (GitStatus, error) {
	return g.write(ctx, c, id, "git.identity", nil, func(repo *Repo) error {
		if _, err := g.run(ctx, repo, []string{"config", "user.name", name}, gitcli.Options{}); err != nil {
			return err
		}
		_, err := g.run(ctx, repo, []string{"config", "user.email", email}, gitcli.Options{})
		return err
	})
}

// Checkout switches branches; create makes a new one from HEAD (or from).
func (g *Git) Checkout(ctx context.Context, c projects.Caller, id, branch string, create bool, from string) (GitStatus, error) {
	return g.write(ctx, c, id, "git.checkout", map[string]any{"branch": branch, "create": create}, func(repo *Repo) error {
		args := []string{"switch", "-q", branch}
		if create {
			args = []string{"switch", "-q", "-c", branch}
			if from != "" {
				args = append(args, from)
			}
		}
		_, err := g.run(ctx, repo, args, gitcli.Options{})
		return err
	})
}

// DeleteBranch deletes a local branch (force: even when it isn't merged).
func (g *Git) DeleteBranch(ctx context.Context, c projects.Caller, id, branch string, force bool) (GitBranches, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return GitBranches{}, err
	}
	flag := "-d"
	if force {
		flag = "-D"
	}
	if err := g.queued(repo, func() error {
		_, err := g.run(ctx, repo, []string{"branch", flag, branch}, gitcli.Options{})
		return err
	}); err != nil {
		return GitBranches{}, err
	}
	if err := g.audit(ctx, c, "git.branch_deleted", row.ID, map[string]any{"branch": branch}); err != nil {
		return GitBranches{}, err
	}
	return g.branches(ctx, repo)
}

var conflictOutput = regexp.MustCompile(`CONFLICT|Automatic merge failed`)

// sync runs a fetch, pull or push and answers what it printed.
func (g *Git) sync(ctx context.Context, c projects.Caller, id, action string, conflictsAreOK bool, meta map[string]any,
	command func(GitStatus, []string) ([]string, error)) (Sync, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return Sync{}, err
	}
	root, _ := filepath.Abs(row.Source.Path)
	status, err := g.statusOf(ctx, root)
	if err != nil {
		return Sync{}, err
	}
	names := []string{}
	for _, r := range status.Remotes {
		names = append(names, r.Name)
	}
	args, err := command(status, names)
	if err != nil {
		return Sync{}, err
	}
	var result gitcli.Result
	if err := g.queued(repo, func() error {
		var err error
		result, err = g.run(ctx, repo, args, gitcli.Options{AllowFailure: true, Timeout: 10 * time.Minute})
		return err
	}); err != nil {
		return Sync{}, err
	}
	output := strings.TrimSpace(result.Stdout + result.Stderr)
	if meta == nil {
		meta = map[string]any{}
	}
	meta["ok"] = result.Code == 0
	if err := g.audit(ctx, c, action, row.ID, meta); err != nil {
		return Sync{}, err
	}
	if result.Code != 0 {
		// A pull that stopped on conflicts did its job: the conflicts show in the status.
		if conflictsAreOK && conflictOutput.MatchString(output) {
			return Sync{redactText(output)}, nil
		}
		return Sync{}, fail("BAD_REQUEST", explainOutput(output))
	}
	return Sync{redactText(output)}, nil
}

func pick(remote string, remotes []string) string {
	if remote != "" {
		return remote
	}
	for _, r := range remotes {
		if r == "origin" {
			return r
		}
	}
	if len(remotes) > 0 {
		return remotes[0]
	}
	return ""
}

// Fetch fetches every remote.
func (g *Git) Fetch(ctx context.Context, c projects.Caller, id string) (Sync, error) {
	return g.sync(ctx, c, id, "git.fetch", false, nil, func(GitStatus, []string) ([]string, error) {
		return []string{"fetch", "--all", "--prune"}, nil
	})
}

// Pull merges the upstream branch in; conflicts show in the status.
func (g *Git) Pull(ctx context.Context, c projects.Caller, id string) (Sync, error) {
	return g.sync(ctx, c, id, "git.pull", true, nil, func(s GitStatus, _ []string) ([]string, error) {
		if s.Upstream == nil {
			return nil, fail("PRECONDITION_FAILED", "This branch isn't on a remote yet. Push it first.")
		}
		return []string{"pull", "--no-rebase", "--no-edit"}, nil
	})
}

// Push pushes the current branch, setting its upstream on the first push.
func (g *Git) Push(ctx context.Context, c projects.Caller, id, remote string) (Sync, error) {
	return g.sync(ctx, c, id, "git.push", false, nil, func(s GitStatus, remotes []string) ([]string, error) {
		if s.Branch == nil {
			return nil, fail("PRECONDITION_FAILED", "Switch to a branch to push.")
		}
		if s.Upstream != nil && remote == "" {
			return []string{"push"}, nil
		}
		target := pick(remote, remotes)
		if target == "" {
			return nil, fail("PRECONDITION_FAILED", "Add a remote to push to first.")
		}
		return []string{"push", "-u", target, "HEAD"}, nil
	})
}

// Abort stops a merge, rebase, cherry-pick or revert that stopped on conflicts.
func (g *Git) Abort(ctx context.Context, c projects.Caller, id string) (GitStatus, error) {
	return g.write(ctx, c, id, "git.abort", nil, func(repo *Repo) error {
		op := operationIn(repo.GitDir)
		if op == nil {
			return fail("BAD_REQUEST", "Nothing to stop.")
		}
		_, err := g.run(ctx, repo, []string{*op, "--abort"}, gitcli.Options{})
		return err
	})
}

func (g *Git) stashes(ctx context.Context, repo *Repo) ([]GitStash, error) {
	r, err := g.run(ctx, repo, []string{"stash", "list", "--format=" + stashFormat}, gitcli.Options{})
	if err != nil {
		return nil, err
	}
	return parseStashes(r.Stdout), nil
}

// stash finds one by its commit: its position changes whenever another is saved or dropped.
func (g *Git) stash(ctx context.Context, repo *Repo, hash string) (GitStash, error) {
	list, err := g.stashes(ctx, repo)
	if err != nil {
		return GitStash{}, err
	}
	for _, s := range list {
		if s.Hash == hash {
			return s, nil
		}
	}
	return GitStash{}, fail("CONFLICT", "That stash is gone. Refresh the list.")
}

func stashRef(s GitStash) string { return "stash@{" + itoa(s.Index) + "}" }

// Stashes lists the saved stashes, newest first.
func (g *Git) Stashes(ctx context.Context, c projects.Caller, id string) ([]GitStash, error) {
	_, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return nil, err
	}
	return g.stashes(ctx, repo)
}

// StashDiff is what one stash holds, untracked files included where Git can show them (2.32+).
func (g *Git) StashDiff(ctx context.Context, c projects.Caller, id, hash string) (GitDiff, error) {
	_, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return GitDiff{}, err
	}
	s, err := g.stash(ctx, repo, hash)
	if err != nil {
		return GitDiff{}, err
	}
	args := []string{"stash", "show", "-p", "--no-ext-diff", "--no-textconv"}
	r, err := g.run(ctx, repo, append(append(args[:5:5], "--include-untracked"), stashRef(s)), gitcli.Options{AllowFailure: true})
	if err != nil {
		return GitDiff{}, err
	}
	if r.Code != 0 {
		if r, err = g.run(ctx, repo, append(args, stashRef(s)), gitcli.Options{}); err != nil {
			return GitDiff{}, err
		}
	}
	return cut(stashRef(s), r.Stdout), nil
}

var (
	noChanges     = regexp.MustCompile(`(?i)No local changes to save`)
	noFirstCommit = regexp.MustCompile(`(?i)You do not have the initial commit yet`)
)

// Stash puts the changes away, leaving the folder clean.
func (g *Git) Stash(ctx context.Context, c projects.Caller, id, message string, includeUntracked bool) (GitStatus, error) {
	return g.write(ctx, c, id, "git.stash", map[string]any{"untracked": includeUntracked}, func(repo *Repo) error {
		args := []string{"stash", "push"}
		if includeUntracked {
			args = append(args, "--include-untracked")
		}
		if message != "" {
			args = append(args, "-m", message)
		}
		r, err := g.run(ctx, repo, args, gitcli.Options{AllowFailure: true, Timeout: 2 * time.Minute, MagicPaths: includeUntracked})
		if err != nil {
			return err
		}
		text := r.Stdout + "\n" + r.Stderr
		switch {
		case r.Code == 0 && noChanges.MatchString(text):
			return fail("BAD_REQUEST", "There are no changes to stash.")
		case r.Code == 0:
			return nil
		case noIdentity.MatchString(text):
			return fail("PRECONDITION_FAILED", "Git needs your name and email for stashes.")
		case noFirstCommit.MatchString(text):
			return fail("BAD_REQUEST", "Commit once before stashing changes.")
		}
		return fail("BAD_REQUEST", explainOutput(text))
	})
}

// StashApply brings a stash's changes back, keeping it (apply) or removing it (pop). Conflicts
// are a result, not an error: Git keeps the stash so nothing is lost.
func (g *Git) StashApply(ctx context.Context, c projects.Caller, id, hash string, pop bool) (GitStatus, bool, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return GitStatus{}, false, err
	}
	conflicted := false
	verb := "apply"
	if pop {
		verb = "pop"
	}
	if err := g.queued(repo, func() error {
		s, err := g.stash(ctx, repo, hash)
		if err != nil {
			return err
		}
		r, err := g.run(ctx, repo, []string{"stash", verb, "--quiet", stashRef(s)}, gitcli.Options{AllowFailure: true, Timeout: 2 * time.Minute})
		if err != nil || r.Code == 0 {
			return err
		}
		// Read the index, not the output: --quiet hides the CONFLICT lines in newer Git.
		unmerged, err := g.run(ctx, repo, []string{"ls-files", "--unmerged"}, gitcli.Options{})
		if err != nil {
			return err
		}
		if strings.TrimSpace(unmerged.Stdout) == "" {
			return fail("BAD_REQUEST", explainOutput(r.Stdout+"\n"+r.Stderr))
		}
		conflicted = true
		return nil
	}); err != nil {
		return GitStatus{}, false, err
	}
	action := "git.stash_applied"
	if pop {
		action = "git.stash_popped"
	}
	if err := g.audit(ctx, c, action, row.ID, map[string]any{"conflicted": conflicted}); err != nil {
		return GitStatus{}, false, err
	}
	root, _ := filepath.Abs(row.Source.Path)
	status, err := g.statusOf(ctx, root)
	return status, conflicted, err
}

// StashDrop deletes a stash.
func (g *Git) StashDrop(ctx context.Context, c projects.Caller, id, hash string) ([]GitStash, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return nil, err
	}
	if err := g.queued(repo, func() error {
		s, err := g.stash(ctx, repo, hash)
		if err != nil {
			return err
		}
		_, err = g.run(ctx, repo, []string{"stash", "drop", "--quiet", stashRef(s)}, gitcli.Options{})
		return err
	}); err != nil {
		return nil, err
	}
	if err := g.audit(ctx, c, "git.stash_dropped", row.ID, map[string]any{"stash": hash[:min(7, len(hash))]}); err != nil {
		return nil, err
	}
	return g.stashes(ctx, repo)
}

func (g *Git) tags(ctx context.Context, repo *Repo) ([]GitTag, error) {
	r, err := g.run(ctx, repo, []string{"for-each-ref", "--sort=-creatordate", "--format=" + tagFormat, "refs/tags"}, gitcli.Options{})
	if err != nil {
		return nil, err
	}
	return parseTags(r.Stdout), nil
}

// Tags lists the tags, newest first.
func (g *Git) Tags(ctx context.Context, c projects.Caller, id string) ([]GitTag, error) {
	_, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return nil, err
	}
	return g.tags(ctx, repo)
}

var alreadyExists = regexp.MustCompile(`(?i)already exists`)

// CreateTag tags HEAD, or commit; a message makes an annotated tag.
func (g *Git) CreateTag(ctx context.Context, c projects.Caller, id, name, commit, message string) ([]GitTag, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return nil, err
	}
	if err := g.queued(repo, func() error {
		target := commit
		if target == "" {
			target = "HEAD"
		}
		found, err := g.run(ctx, repo, []string{"rev-parse", "-q", "--verify", target + "^{commit}"}, gitcli.Options{AllowFailure: true})
		if err != nil {
			return err
		}
		if found.Code != 0 {
			if commit != "" {
				return fail("BAD_REQUEST", "That commit doesn't exist.")
			}
			return fail("BAD_REQUEST", "Commit once before adding a tag.")
		}
		args := []string{"tag"}
		if message != "" {
			args = append(args, "-a", "-m", message)
		}
		r, err := g.run(ctx, repo, append(args, name, strings.TrimSpace(found.Stdout)), gitcli.Options{AllowFailure: true})
		if err != nil || r.Code == 0 {
			return err
		}
		text := r.Stdout + "\n" + r.Stderr
		switch {
		case alreadyExists.MatchString(text):
			return fail("CONFLICT", "A tag named "+name+" already exists.")
		case noIdentity.MatchString(text):
			return fail("PRECONDITION_FAILED", "Git needs your name and email for tags that have a message.")
		}
		return fail("BAD_REQUEST", explainOutput(text))
	}); err != nil {
		return nil, err
	}
	meta := map[string]any{"name": name, "annotated": message != ""}
	if commit != "" {
		meta["commit"] = commit[:min(7, len(commit))]
	}
	if err := g.audit(ctx, c, "git.tag_created", row.ID, meta); err != nil {
		return nil, err
	}
	return g.tags(ctx, repo)
}

// DeleteTag deletes a local tag (a pushed copy stays on the remote).
func (g *Git) DeleteTag(ctx context.Context, c projects.Caller, id, name string) ([]GitTag, error) {
	row, repo, err := g.repo(ctx, c, id)
	if err != nil {
		return nil, err
	}
	if err := g.queued(repo, func() error {
		_, err := g.run(ctx, repo, []string{"tag", "-d", name}, gitcli.Options{})
		return err
	}); err != nil {
		return nil, err
	}
	if err := g.audit(ctx, c, "git.tag_deleted", row.ID, map[string]any{"name": name}); err != nil {
		return nil, err
	}
	return g.tags(ctx, repo)
}

// PushTags pushes one tag, or all of them.
func (g *Git) PushTags(ctx context.Context, c projects.Caller, id, name, remote string) (Sync, error) {
	label := name
	if label == "" {
		label = "all"
	}
	return g.sync(ctx, c, id, "git.tag_pushed", false, map[string]any{"name": label}, func(_ GitStatus, remotes []string) ([]string, error) {
		target := pick(remote, remotes)
		known := false
		for _, r := range remotes {
			known = known || r == target
		}
		if target == "" || !known {
			return nil, fail("PRECONDITION_FAILED", "Add a remote to push to first.")
		}
		if name != "" {
			return []string{"push", target, "refs/tags/" + name}, nil
		}
		return []string{"push", target, "--tags"}, nil
	})
}

const badURL = "Use an https:// or ssh address, like https://github.com/you/app.git"

// AddRemote adds a remote; only network URLs.
func (g *Git) AddRemote(ctx context.Context, c projects.Caller, id, name, url string) (GitStatus, error) {
	if !IsCloneURL(url) {
		return GitStatus{}, fail("BAD_REQUEST", badURL)
	}
	return g.write(ctx, c, id, "git.remote_added", map[string]any{"name": name}, func(repo *Repo) error {
		_, err := g.run(ctx, repo, []string{"remote", "add", name, url}, gitcli.Options{})
		return err
	})
}

// Clone clones a repository into a new (or empty) folder, to add it as an app.
func (g *Git) Clone(ctx context.Context, c projects.Caller, url, target string) (string, error) {
	if !IsCloneURL(url) {
		return "", fail("BAD_REQUEST", badURL)
	}
	if !filepath.IsAbs(target) {
		return "", fail("BAD_REQUEST", "Choose a full folder path")
	}
	folder := filepath.Clean(target)
	if entries, err := os.ReadDir(folder); err == nil && len(entries) > 0 {
		return "", fail("CONFLICT", "That folder already has files in it")
	}
	parent := filepath.Dir(folder)
	if !exists(parent) {
		return "", fail("BAD_REQUEST", parent+" doesn't exist")
	}
	if _, err := g.Git.Run(ctx, parent, []string{"clone", "-q", "--", url, folder}, gitcli.Options{Timeout: 15 * time.Minute}); err != nil {
		return "", gitFail(err)
	}
	return folder, g.audit(ctx, c, "git.cloned", folder, map[string]any{"url": RedactURL(url)})
}

func itoa(n int) string { return strconv.Itoa(n) }
