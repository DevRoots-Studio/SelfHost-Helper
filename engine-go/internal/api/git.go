package api

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

var (
	badRefName = regexp.MustCompile(`[\s~^:?*[\\]|\.\.|@\{|//|/$|\.lock$|^/`)
	badTagName = regexp.MustCompile(`[\s~^:?*[\\]|\.\.|@\{|//|/$|\.$|\.lock$|^/|^@$`)
	remoteName = regexp.MustCompile(`^[A-Za-z0-9][\w.-]{0,99}$`)
	stashHash  = regexp.MustCompile(`^[0-9a-f]{40,64}$`)
	commitHash = regexp.MustCompile(`(?i)^[0-9a-f]{4,64}$`)
	emailLike  = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)
)

// repoPath is a "/"-separated path in the repository that stays inside it.
func repoPath(p string) error {
	if n := utf16Len(p); n < 1 || n > 1000 {
		return invalid("path must be 1–1000 characters")
	}
	if strings.HasPrefix(p, "/") || drive.MatchString(p) {
		return invalid("Path must stay inside the repository")
	}
	for _, part := range strings.Split(p, "/") {
		if part == ".." {
			return invalid("Path must stay inside the repository")
		}
	}
	return nil
}

func repoPaths(r *Request) ([]string, error) {
	paths := []string{}
	if raw, ok := r.Input["paths"]; ok {
		if json.Unmarshal(raw, &paths) != nil || len(paths) > 2000 {
			return nil, invalid("paths must be a list of at most 2000 paths")
		}
	}
	for _, p := range paths {
		if err := repoPath(p); err != nil {
			return nil, err
		}
	}
	return paths, nil
}

// refName is a trimmed branch or tag name (Git has the last word).
func refName(r *Request, key string, bad *regexp.Regexp, required bool) (string, error) {
	raw, ok := r.Input[key]
	if !ok {
		if required {
			return "", invalid(key + " is required")
		}
		return "", nil
	}
	var name string
	if json.Unmarshal(raw, &name) != nil {
		return "", invalid(key + " must be text")
	}
	name = contract.Trim(name)
	if n := utf16Len(name); n < 1 || n > 250 || strings.HasPrefix(name, "-") || bad.MatchString(name) {
		if bad == badTagName {
			return "", invalid("Not a valid tag name")
		}
		return "", invalid("Not a valid branch name")
	}
	return name, nil
}

// flag is an optional boolean; GET queries send it as "true"/"false".
func flag(r *Request, key string) (bool, error) {
	raw, ok := r.Input[key]
	if !ok {
		return false, nil
	}
	var b bool
	if json.Unmarshal(raw, &b) == nil {
		return b, nil
	}
	var s string
	if json.Unmarshal(raw, &s) == nil && (s == "true" || s == "false") {
		return s == "true", nil
	}
	return false, invalid(key + " must be true or false")
}

func optText(r *Request, key string, max int, trim bool) (string, error) {
	raw, ok := r.Input[key]
	if !ok {
		return "", nil
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return "", invalid(key + " must be text")
	}
	if trim {
		s = contract.Trim(s)
	}
	if utf16Len(s) > max {
		return "", invalid(key + " is too long")
	}
	return s, nil
}

func hashInput(r *Request) (string, error) {
	h := str(r, "hash")
	if !stashHash.MatchString(h) {
		return "", invalid("hash must be a stash's commit")
	}
	return h, nil
}

func (s *Server) gitRoutes() []route {
	g := s.Git
	read, write := perm(contract.GitRead), perm(contract.GitWrite)
	id := func(r *Request) string { return str(r, "id") }
	return []route{
		{"GET", "/services/{id}/git", read, func(r *Request) (any, error) { return g.Status(r.Ctx, *r.Caller, id(r)) }},
		{"GET", "/services/{id}/git/diff", read, func(r *Request) (any, error) {
			p := str(r, "path")
			if err := repoPath(p); err != nil {
				return nil, err
			}
			staged, err := flag(r, "staged")
			if err != nil {
				return nil, err
			}
			return g.Diff(r.Ctx, *r.Caller, id(r), p, staged)
		}},
		{"GET", "/services/{id}/git/log", read, func(r *Request) (any, error) {
			limit, skip := intInput(r, "limit", 50), intInput(r, "skip", 0)
			if limit < 1 || limit > 200 || skip < 0 {
				return nil, invalid("limit must be 1–200 and skip 0 or more")
			}
			commits, more, err := g.Log(r.Ctx, *r.Caller, id(r), limit, skip)
			return map[string]any{"commits": commits, "more": more}, err
		}},
		{"GET", "/services/{id}/git/branches", read, func(r *Request) (any, error) { return g.Branches(r.Ctx, *r.Caller, id(r)) }},
		{"GET", "/services/{id}/git/stashes", read, func(r *Request) (any, error) {
			list, err := g.Stashes(r.Ctx, *r.Caller, id(r))
			return map[string]any{"stashes": list}, err
		}},
		{"GET", "/services/{id}/git/stashes/diff", read, func(r *Request) (any, error) {
			h, err := hashInput(r)
			if err != nil {
				return nil, err
			}
			return g.StashDiff(r.Ctx, *r.Caller, id(r), h)
		}},
		{"GET", "/services/{id}/git/tags", read, func(r *Request) (any, error) {
			list, err := g.Tags(r.Ctx, *r.Caller, id(r))
			return map[string]any{"tags": list}, err
		}},
		{"POST", "/services/{id}/git/init", write, func(r *Request) (any, error) { return g.Init(r.Ctx, *r.Caller, id(r)) }},
		{"POST", "/services/{id}/git/stage", write, func(r *Request) (any, error) {
			paths, err := repoPaths(r)
			if err != nil {
				return nil, err
			}
			return g.Stage(r.Ctx, *r.Caller, id(r), paths)
		}},
		{"POST", "/services/{id}/git/unstage", write, func(r *Request) (any, error) {
			paths, err := repoPaths(r)
			if err != nil {
				return nil, err
			}
			return g.Unstage(r.Ctx, *r.Caller, id(r), paths)
		}},
		{"POST", "/services/{id}/git/discard", write, func(r *Request) (any, error) {
			paths, err := repoPaths(r)
			if err == nil && len(paths) == 0 {
				err = invalid("paths needs at least one path")
			}
			if err != nil {
				return nil, err
			}
			return g.Discard(r.Ctx, *r.Caller, id(r), paths)
		}},
		{"POST", "/services/{id}/git/commit", write, func(r *Request) (any, error) {
			message, err := optText(r, "message", 20_000, true)
			if err == nil && message == "" {
				err = invalid("message is required")
			}
			if err != nil {
				return nil, err
			}
			amend, err := flag(r, "amend")
			if err != nil {
				return nil, err
			}
			commit, status, err := g.Commit(r.Ctx, *r.Caller, id(r), message, amend)
			return map[string]any{"commit": commit, "status": status}, err
		}},
		{"PUT", "/services/{id}/git/identity", write, func(r *Request) (any, error) {
			name, email := contract.Trim(str(r, "name")), contract.Trim(str(r, "email"))
			if n := utf16Len(name); n < 1 || n > 200 {
				return nil, invalid("name must be 1–200 characters")
			}
			if utf16Len(email) > 320 || !emailLike.MatchString(email) {
				return nil, invalid("Invalid email address")
			}
			return g.SetIdentity(r.Ctx, *r.Caller, id(r), name, email)
		}},
		{"POST", "/services/{id}/git/checkout", write, func(r *Request) (any, error) {
			branch, err := refName(r, "branch", badRefName, true)
			if err != nil {
				return nil, err
			}
			from, err := refName(r, "from", badRefName, false)
			if err != nil {
				return nil, err
			}
			create, err := flag(r, "create")
			if err != nil {
				return nil, err
			}
			return g.Checkout(r.Ctx, *r.Caller, id(r), branch, create, from)
		}},
		{"DELETE", "/services/{id}/git/branches", write, func(r *Request) (any, error) {
			branch, err := refName(r, "branch", badRefName, true)
			if err != nil {
				return nil, err
			}
			force, err := flag(r, "force")
			if err != nil {
				return nil, err
			}
			return g.DeleteBranch(r.Ctx, *r.Caller, id(r), branch, force)
		}},
		{"POST", "/services/{id}/git/fetch", write, func(r *Request) (any, error) { return g.Fetch(r.Ctx, *r.Caller, id(r)) }},
		{"POST", "/services/{id}/git/pull", write, func(r *Request) (any, error) { return g.Pull(r.Ctx, *r.Caller, id(r)) }},
		{"POST", "/services/{id}/git/push", write, func(r *Request) (any, error) {
			remote, err := optText(r, "remote", 200, false)
			if _, given := r.Input["remote"]; err == nil && given && remote == "" {
				err = invalid("remote can't be empty")
			}
			if err != nil {
				return nil, err
			}
			return g.Push(r.Ctx, *r.Caller, id(r), remote)
		}},
		{"POST", "/services/{id}/git/abort", write, func(r *Request) (any, error) { return g.Abort(r.Ctx, *r.Caller, id(r)) }},
		{"POST", "/services/{id}/git/stashes", write, func(r *Request) (any, error) {
			message, err := optText(r, "message", 1000, true)
			if err != nil {
				return nil, err
			}
			untracked, err := flag(r, "includeUntracked")
			if err != nil {
				return nil, err
			}
			return g.Stash(r.Ctx, *r.Caller, id(r), message, untracked)
		}},
		{"POST", "/services/{id}/git/stashes/apply", write, func(r *Request) (any, error) {
			h, err := hashInput(r)
			if err != nil {
				return nil, err
			}
			pop, err := flag(r, "pop")
			if err != nil {
				return nil, err
			}
			status, conflicted, err := g.StashApply(r.Ctx, *r.Caller, id(r), h, pop)
			return map[string]any{"status": status, "conflicted": conflicted}, err
		}},
		{"DELETE", "/services/{id}/git/stashes", write, func(r *Request) (any, error) {
			h, err := hashInput(r)
			if err != nil {
				return nil, err
			}
			list, err := g.StashDrop(r.Ctx, *r.Caller, id(r), h)
			return map[string]any{"stashes": list}, err
		}},
		{"POST", "/services/{id}/git/tags", write, func(r *Request) (any, error) {
			name, err := refName(r, "name", badTagName, true)
			if err != nil {
				return nil, err
			}
			commit := ""
			if _, given := r.Input["commit"]; given {
				if commit = str(r, "commit"); !commitHash.MatchString(commit) {
					return nil, invalid("commit must be a commit hash")
				}
			}
			message, err := optText(r, "message", 10_000, true)
			if err != nil {
				return nil, err
			}
			list, err := g.CreateTag(r.Ctx, *r.Caller, id(r), name, commit, message)
			return map[string]any{"tags": list}, err
		}},
		{"DELETE", "/services/{id}/git/tags", write, func(r *Request) (any, error) {
			name, err := refName(r, "name", badTagName, true)
			if err != nil {
				return nil, err
			}
			list, err := g.DeleteTag(r.Ctx, *r.Caller, id(r), name)
			return map[string]any{"tags": list}, err
		}},
		{"POST", "/services/{id}/git/tags/push", write, func(r *Request) (any, error) {
			name, err := refName(r, "name", badTagName, false)
			if err != nil {
				return nil, err
			}
			remote := ""
			if _, given := r.Input["remote"]; given {
				if remote = contract.Trim(str(r, "remote")); !remoteName.MatchString(remote) {
					return nil, invalid("Not a valid remote name")
				}
			}
			return g.PushTags(r.Ctx, *r.Caller, id(r), name, remote)
		}},
		{"POST", "/services/{id}/git/remotes", write, func(r *Request) (any, error) {
			name, url := contract.Trim(str(r, "name")), contract.Trim(str(r, "url"))
			if !remoteName.MatchString(name) {
				return nil, invalid("Use letters, digits, dots, dashes")
			}
			if n := utf16Len(url); n < 1 || n > 2000 {
				return nil, invalid("url must be 1–2000 characters")
			}
			return g.AddRemote(r.Ctx, *r.Caller, id(r), name, url)
		}},
		{"POST", "/git/clone", perm(contract.ProjectCreate), func(r *Request) (any, error) {
			url, target := contract.Trim(str(r, "url")), str(r, "path")
			if n := utf16Len(url); n < 1 || n > 2000 {
				return nil, invalid("url must be 1–2000 characters")
			}
			if n := utf16Len(target); n < 1 || n > 1000 {
				return nil, invalid("path must be 1–1000 characters")
			}
			folder, err := g.Clone(r.Ctx, *r.Caller, url, target)
			return map[string]string{"path": folder}, err
		}},
	}
}
