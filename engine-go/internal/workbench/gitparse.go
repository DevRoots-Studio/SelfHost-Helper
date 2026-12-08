package workbench

import (
	"regexp"
	"sort"
	"strconv"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// GitFile is a changed file: what changed in the index (staged) and in the folder.
type GitFile struct {
	Path       string  `json:"path"`
	From       *string `json:"from,omitempty"` // the old path of a rename or copy
	Staged     *string `json:"staged"`
	Unstaged   *string `json:"unstaged"`
	Conflicted bool    `json:"conflicted"`
}

type parsedStatus struct {
	branch, head, upstream *string
	ahead, behind          int
	files                  []GitFile
}

var change = map[byte]string{'A': "added", 'M': "modified", 'D': "deleted", 'R': "renamed", 'C': "copied", 'T': "typechange"}

func changeOf(b byte) *string {
	if c, ok := change[b]; ok {
		return &c
	}
	return nil
}

func ptr[T any](v T) *T { return &v }

// localeOrder is JavaScript's default localeCompare (the root collation).
var localeOrder = collate.New(language.Und)

var aheadBehind = regexp.MustCompile(`^\+(\d+) -(\d+)$`)

// parseStatus reads `git status --porcelain=v2 --branch -z`: NUL-separated records, a rename's
// old path in the record after it.
func parseStatus(out string) parsedStatus {
	var s parsedStatus
	records := strings.Split(out, "\x00")
	for i := 0; i < len(records); i++ {
		record := records[i]
		if record == "" {
			continue
		}
		if strings.HasPrefix(record, "# ") {
			parts := strings.Split(record, " ")
			if len(parts) < 2 {
				continue
			}
			value := strings.Join(parts[2:], " ")
			switch parts[1] {
			case "branch.oid":
				if value != "(initial)" {
					s.head = ptr(value[:min(7, len(value))])
				}
			case "branch.head":
				if value != "(detached)" {
					s.branch = ptr(value)
				}
			case "branch.upstream":
				s.upstream = ptr(value)
			case "branch.ab":
				if m := aheadBehind.FindStringSubmatch(value); m != nil {
					s.ahead, _ = strconv.Atoi(m[1])
					s.behind, _ = strconv.Atoi(m[2])
				}
			}
			continue
		}
		fields := strings.Split(record, " ")
		switch record[0] {
		case '?':
			s.files = append(s.files, GitFile{Path: record[min(2, len(record)):], Unstaged: ptr("untracked")})
		case '1', '2':
			// 1 XY sub mH mI mW hH hI path / 2 XY sub mH mI mW hH hI Xscore path, then the old path.
			skip := 8
			if record[0] == '2' {
				skip = 9
			}
			if len(fields) <= skip || len(fields[1]) < 2 {
				continue
			}
			f := GitFile{Path: strings.Join(fields[skip:], " "), Staged: changeOf(fields[1][0]), Unstaged: changeOf(fields[1][1])}
			if record[0] == '2' {
				i++
				from := ""
				if i < len(records) {
					from = records[i]
				}
				f.From = &from
			}
			s.files = append(s.files, f)
		case 'u':
			if len(fields) > 10 {
				s.files = append(s.files, GitFile{Path: strings.Join(fields[10:], " "), Unstaged: ptr("modified"), Conflicted: true})
			}
		}
	}
	sort.SliceStable(s.files, func(i, j int) bool { return localeOrder.CompareString(s.files[i].Path, s.files[j].Path) < 0 })
	return s
}

// GitCommit is a commit as the API returns it.
type GitCommit struct {
	Hash    string   `json:"hash"`
	Short   string   `json:"short"`
	Subject string   `json:"subject"`
	Author  string   `json:"author"`
	Email   string   `json:"email"`
	At      int64    `json:"at"`
	Refs    []string `json:"refs"`
}

// logFormat separates fields with a unit separator and records with a record separator.
const logFormat = "%H%x1f%h%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s%x1e"

func field(parts []string, i int) string {
	if i < len(parts) {
		return parts[i]
	}
	return ""
}

func seconds(s string) int64 {
	n, _ := strconv.ParseInt(strings.TrimSpace(s), 10, 64)
	return n * 1000
}

func records(out, sep string, trim string) []string {
	var recs []string
	for _, r := range strings.Split(out, sep) {
		if r = strings.TrimLeft(r, trim); r != "" {
			recs = append(recs, r)
		}
	}
	return recs
}

func parseLog(out string) []GitCommit {
	commits := []GitCommit{}
	for _, r := range records(out, "\x1e", " \t\r\n") {
		p := strings.Split(r, "\x1f")
		refs := []string{}
		for _, ref := range strings.Split(field(p, 5), ", ") {
			if ref = strings.TrimSpace(ref); ref != "" {
				refs = append(refs, ref)
			}
		}
		at := field(p, 4)
		if at == "" {
			at = "0"
		}
		commits = append(commits, GitCommit{Hash: field(p, 0), Short: field(p, 1), Author: field(p, 2), Email: field(p, 3),
			At: seconds(at), Refs: refs, Subject: field(p, 6)})
	}
	return commits
}

// GitBranch is a local branch.
type GitBranch struct {
	Name     string  `json:"name"`
	Upstream *string `json:"upstream"`
	Ahead    int     `json:"ahead"`
	Behind   int     `json:"behind"`
	At       int64   `json:"at"`
}

// GitBranches is the local branches, the current one, and the remote ones.
type GitBranches struct {
	Current *string     `json:"current"`
	Local   []GitBranch `json:"local"`
	Remote  []string    `json:"remote"`
}

const branchFormat = "%(refname:short)%1f%(upstream:short)%1f%(upstream:track,nobracket)%1f%(committerdate:unix)%1f%(HEAD)"

var (
	aheadRe  = regexp.MustCompile(`ahead (\d+)`)
	behindRe = regexp.MustCompile(`behind (\d+)`)
)

func parseBranches(local, remote string) GitBranches {
	out := GitBranches{Local: []GitBranch{}, Remote: []string{}}
	for _, line := range strings.Split(local, "\n") {
		if line == "" {
			continue
		}
		p := strings.Split(line, "\x1f")
		b := GitBranch{Name: field(p, 0), At: seconds(field(p, 3))}
		if u := field(p, 1); u != "" {
			b.Upstream = &u
		}
		if m := aheadRe.FindStringSubmatch(field(p, 2)); m != nil {
			b.Ahead, _ = strconv.Atoi(m[1])
		}
		if m := behindRe.FindStringSubmatch(field(p, 2)); m != nil {
			b.Behind, _ = strconv.Atoi(m[1])
		}
		if field(p, 4) == "*" {
			out.Current = ptr(b.Name)
		}
		out.Local = append(out.Local, b)
	}
	for _, line := range strings.Split(remote, "\n") {
		if line = strings.TrimSpace(line); line != "" && !strings.HasSuffix(line, "/HEAD") && strings.Contains(line, "/") {
			out.Remote = append(out.Remote, line)
		}
	}
	return out
}

// GitStash is a saved stash.
type GitStash struct {
	Hash    string  `json:"hash"`
	Index   int     `json:"index"`
	Message string  `json:"message"`
	Branch  *string `json:"branch"`
	At      int64   `json:"at"`
}

const stashFormat = "%H%x1f%gd%x1f%ct%x1f%gs%x1e"

var (
	stashSubject = regexp.MustCompile(`(?s)^(WIP on|On) (.*?): (.*)$`)
	stashIndex   = regexp.MustCompile(`\{(\d+)\}`)
)

func parseStashes(out string) []GitStash {
	stashes := []GitStash{}
	for position, r := range records(out, "\x1e", " \t\r\n") {
		p := strings.Split(r, "\x1f")
		text := strings.TrimSpace(field(p, 3))
		s := GitStash{Hash: field(p, 0), Index: position, Message: text, At: seconds(field(p, 2))}
		if m := stashIndex.FindStringSubmatch(field(p, 1)); m != nil {
			s.Index, _ = strconv.Atoi(m[1])
		}
		// "On main: my message", or "WIP on main: abc1234 subject" kept whole, as Git's own.
		if m := stashSubject.FindStringSubmatch(text); m != nil {
			if m[1] == "On" {
				s.Message = m[3]
			}
			if m[2] != "" && m[2] != "(no branch)" {
				s.Branch = ptr(m[2])
			}
		}
		stashes = append(stashes, s)
	}
	return stashes
}

// GitTag is a tag and the commit it points to.
type GitTag struct {
	Name      string  `json:"name"`
	Hash      string  `json:"hash"`
	Short     string  `json:"short"`
	Subject   string  `json:"subject"`
	Annotated bool    `json:"annotated"`
	Message   *string `json:"message"`
	Tagger    *string `json:"tagger"`
	At        int64   `json:"at"`
}

// tagFormat's `*` fields are those of the commit an annotated tag points to.
const tagFormat = "%(refname:short)%1f%(objecttype)%1f%(objectname)%1f%(*objectname)%1f%(creatordate:unix)%1f%(taggername)%1f%(*subject)%1f%(subject)%1f%(contents)%1e"

func parseTags(out string) []GitTag {
	tags := []GitTag{}
	for _, r := range records(out, "\x1e", "\n") {
		p := strings.Split(r, "\x1f")
		annotated := field(p, 1) == "tag"
		hash := field(p, 2)
		if annotated && field(p, 3) != "" {
			hash = field(p, 3)
		}
		t := GitTag{Name: field(p, 0), Hash: hash, Short: hash[:min(7, len(hash))], Subject: field(p, 7), Annotated: annotated, At: seconds(field(p, 4))}
		if annotated {
			t.Subject = field(p, 6)
			if m := strings.TrimSpace(field(p, 8)); m != "" {
				t.Message = &m
			}
			if tg := field(p, 5); tg != "" {
				t.Tagger = &tg
			}
		}
		tags = append(tags, t)
	}
	return tags
}

var (
	networkURL = regexp.MustCompile(`(?i)^(https?|ssh|git)://[^\s]+$`)
	scpURL     = regexp.MustCompile(`^[\w.-]+@[\w.-]+:[^\s]+$`)
)

// IsCloneURL allows only network URLs: https, ssh, git, and scp-like user@host:path.
func IsCloneURL(url string) bool {
	if networkURL.MatchString(url) {
		return true
	}
	return scpURL.MatchString(url) && !strings.HasPrefix(url, "-")
}

var (
	urlCredentials  = regexp.MustCompile(`(?i)^([a-z][\w+.-]*://)[^/@\s]+@`)
	textCredentials = regexp.MustCompile(`(?i)([a-z][\w+.-]*://)[^/@\s]+@`)
)

// RedactURL keeps credentials in a URL (https://user:token@host) inside the engine.
func RedactURL(url string) string { return urlCredentials.ReplaceAllString(url, "$1") }

func redactText(text string) string { return textCredentials.ReplaceAllString(text, "$1") }
