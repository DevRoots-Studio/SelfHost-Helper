package workbench

import (
	"bufio"
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

const (
	maxSearchBytes = 2 * 1024 * 1024 // larger files aren't searched (bundles, data dumps)
	searchTime     = 15 * time.Second
	maxPreview     = 300
)

func nowMs() int64 { return time.Now().UnixMilli() }

// Both searches skip these (dependencies, builds), as editors do, ignored by Git or not.
var skipDirs = []string{".git", "node_modules", ".venv", "venv", "__pycache__", "target", ".selfhost", "vendor", "dist", "build", ".next"}

// SearchInput is what to look for.
type SearchInput struct {
	Query         string `json:"query"`
	Regex         bool   `json:"regex"`
	CaseSensitive bool   `json:"caseSensitive"`
	WholeWord     bool   `json:"wholeWord"`
	Include       string `json:"include"`
	Exclude       string `json:"exclude"`
	Limit         int    `json:"limit"`
}

// Match is one line that matched. Offsets are in UTF-16 units, as the client's editor counts.
type Match struct {
	Path    string   `json:"path"`
	Line    int      `json:"line"`
	Column  int      `json:"column"`
	Length  int      `json:"length"`
	Preview string   `json:"preview"`
	Ranges  [][2]int `json:"ranges"`
}

// SearchResult is the matches, whether there were more, and which search ran.
type SearchResult struct {
	Matches   []Match `json:"matches"`
	Truncated bool    `json:"truncated"`
	Engine    string  `json:"engine"` // ripgrep | builtin
}

func globs(list string) []string {
	var out []string
	for _, g := range strings.Split(list, ",") {
		if g = strings.TrimSpace(g); g != "" {
			out = append(out, g)
		}
	}
	return out
}

// window cuts a long line to a window around its first match, moving the ranges with it.
func window(line []uint16, ranges [][2]int) (string, [][2]int) {
	if len(line) <= maxPreview {
		return string(utf16.Decode(line)), ranges
	}
	first := 0
	if len(ranges) > 0 {
		first = ranges[0][0]
	}
	start := max(0, min(first-60, len(line)-maxPreview))
	end := start + maxPreview
	lead, tail := "", ""
	if start > 0 {
		lead = "…"
	}
	if end < len(line) {
		tail = "…"
	}
	shift := start
	if lead != "" {
		shift-- // "…" is one UTF-16 unit (three bytes)
	}
	moved := [][2]int{}
	for _, r := range ranges {
		if r[0] >= start && r[0] < end {
			moved = append(moved, [2]int{r[0] - shift, min(r[1], end) - shift})
		}
	}
	return lead + string(utf16.Decode(line[start:end])) + tail, moved
}

func located(ranges [][2]int) (int, int) {
	if len(ranges) == 0 {
		return 0, 0
	}
	return ranges[0][0], ranges[0][1] - ranges[0][0]
}

// units turns a byte offset in a UTF-8 line into UTF-16 units.
func units(text string, b int) int {
	n := 0
	for _, r := range text[:min(b, len(text))] {
		n += utf16.RuneLen(r)
	}
	return n
}

func toMatch(file, text string, byteRanges [][2]int, line int) Match {
	text = strings.TrimSuffix(strings.TrimSuffix(text, "\n"), "\r")
	ranges := make([][2]int, len(byteRanges))
	for i, r := range byteRanges {
		ranges[i] = [2]int{units(text, r[0]), units(text, r[1])}
	}
	col, length := located(ranges)
	preview, moved := window(utf16.Encode([]rune(text)), ranges)
	return Match{Path: file, Line: line, Column: col, Length: length, Preview: preview, Ranges: moved}
}

// Search looks through an app folder's text files: with ripgrep when there is one, else with a
// built-in walk over the same kinds of files. Both stop at the limit or after 15 s.
func (s *Service) Search(ctx context.Context, c projects.Caller, id string, in SearchInput) (SearchResult, error) {
	_, root, err := s.app(ctx, c, id)
	if err != nil {
		return SearchResult{}, err
	}
	if _, err := os.Stat(root); err != nil {
		return SearchResult{}, fail("NOT_FOUND", "The app's folder isn't there anymore")
	}
	if s.Ripgrep != nil {
		if rg := s.Ripgrep(); rg != "" {
			return withRipgrep(ctx, rg, root, in)
		}
	}
	return builtin(root, in)
}

type rgText struct {
	Text  *string `json:"text"`
	Bytes *string `json:"bytes"`
}

func (t rgText) String() string {
	if t.Text != nil {
		return *t.Text
	}
	if t.Bytes != nil {
		raw, _ := base64.StdEncoding.DecodeString(*t.Bytes)
		return string(raw)
	}
	return ""
}

var badPattern = regexp.MustCompile(`(?i)regex parse error|error parsing`)

func withRipgrep(ctx context.Context, rg, root string, in SearchInput) (SearchResult, error) {
	args := []string{"--json", "--no-config", "--hidden", "--no-require-git"}
	for _, d := range skipDirs {
		args = append(args, "--glob", "!"+d)
	}
	args = append(args, "--max-filesize", "2097152")
	if in.CaseSensitive {
		args = append(args, "--case-sensitive")
	} else {
		args = append(args, "--ignore-case")
	}
	if in.WholeWord {
		args = append(args, "--word-regexp")
	}
	if !in.Regex {
		args = append(args, "--fixed-strings")
	}
	for _, g := range globs(in.Include) {
		args = append(args, "--glob", g)
	}
	for _, g := range globs(in.Exclude) {
		args = append(args, "--glob", "!"+g)
	}
	args = append(args, "--regexp", in.Query, ".")
	ctx, cancel := context.WithTimeout(ctx, searchTime)
	defer cancel()
	cmd := exec.CommandContext(ctx, rg, args...)
	cmd.Dir = root
	hide(cmd)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return SearchResult{}, err
	}
	if err := cmd.Start(); err != nil {
		return SearchResult{}, err
	}
	result := SearchResult{Matches: []Match{}, Engine: "ripgrep"}
	lines := bufio.NewScanner(out)
	lines.Buffer(make([]byte, 1<<20), 64<<20)
	for lines.Scan() {
		var event struct {
			Type string `json:"type"`
			Data struct {
				Path       rgText `json:"path"`
				Lines      rgText `json:"lines"`
				LineNumber int    `json:"line_number"`
				Submatches []struct {
					Start int `json:"start"`
					End   int `json:"end"`
				} `json:"submatches"`
			} `json:"data"`
		}
		if json.Unmarshal(lines.Bytes(), &event) != nil || event.Type != "match" {
			continue
		}
		d := event.Data
		ranges := make([][2]int, len(d.Submatches))
		for i, m := range d.Submatches {
			ranges[i] = [2]int{m.Start, m.End}
		}
		file := strings.TrimPrefix(strings.TrimPrefix(d.Path.String(), "./"), ".\\")
		result.Matches = append(result.Matches, toMatch(filepath.ToSlash(file), d.Lines.String(), ranges, d.LineNumber))
		if len(result.Matches) >= in.Limit {
			result.Truncated = true
			cancel()
			break
		}
	}
	waitErr := cmd.Wait()
	if ctx.Err() != nil {
		result.Truncated = true
	}
	// 0: found, 1: nothing, 2: an error (a bad pattern, or some unreadable files).
	if code := cmd.ProcessState.ExitCode(); waitErr != nil && code == 2 && len(result.Matches) == 0 && !result.Truncated &&
		badPattern.MatchString(stderr.String()) {
		return SearchResult{}, fail("BAD_REQUEST", "That isn't a valid pattern. "+lastLine(stderr.String()))
	}
	return result, nil
}

func lastLine(s string) string {
	var last string
	for _, l := range strings.Split(s, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			last = l
		}
	}
	return last
}

// BuiltinPattern is the pattern the built-in search uses for the options ripgrep gets.
func BuiltinPattern(in SearchInput) (*regexp.Regexp, error) {
	source := in.Query
	if !in.Regex {
		source = regexp.QuoteMeta(source)
	}
	if in.WholeWord {
		source = `\b(?:` + source + `)\b`
	}
	if !in.CaseSensitive {
		source = "(?i)" + source
	}
	re, err := regexp.Compile(source)
	if err != nil {
		return nil, fail("BAD_REQUEST", "That isn't a valid pattern: "+err.Error())
	}
	return re, nil
}

var (
	globSpecial = regexp.MustCompile(`[.+^${}()|[\]\\]`)
)

// globMatcher is a small glob matcher: *, **, ?; a glob without "/" matches a file name.
func globMatcher(list []string) func(rel string) bool {
	if len(list) == 0 {
		return nil
	}
	type compiled struct {
		re   *regexp.Regexp
		name bool
	}
	var res []compiled
	for _, g := range list {
		body := globSpecial.ReplaceAllString(g, `\$0`)
		body = strings.ReplaceAll(body, "**/", "")
		body = strings.ReplaceAll(body, "**", "")
		body = strings.ReplaceAll(body, "*", "[^/]*")
		body = strings.ReplaceAll(body, "?", "[^/]")
		body = strings.ReplaceAll(body, "", "(?:.*/)?")
		body = strings.ReplaceAll(body, "", ".*")
		if re, err := regexp.Compile("^" + body + "$"); err == nil {
			res = append(res, compiled{re, !strings.Contains(g, "/")})
		}
	}
	return func(rel string) bool {
		for _, c := range res {
			subject := rel
			if c.name {
				subject = path.Base(rel)
			}
			if c.re.MatchString(subject) || c.re.MatchString(rel) {
				return true
			}
		}
		return false
	}
}

func builtin(root string, in SearchInput) (SearchResult, error) {
	pattern, err := BuiltinPattern(in)
	if err != nil {
		return SearchResult{}, err
	}
	include, exclude := globMatcher(globs(in.Include)), globMatcher(globs(in.Exclude))
	deadline := time.Now().Add(searchTime)
	result := SearchResult{Matches: []Match{}, Engine: "builtin"}
	skip := map[string]bool{}
	for _, d := range skipDirs {
		skip[d] = true
	}
	var walk func(dir string)
	walk = func(dir string) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		sort.Slice(entries, func(i, j int) bool { return names.CompareString(entries[i].Name(), entries[j].Name()) < 0 })
		for _, e := range entries {
			if result.Truncated {
				return
			}
			if time.Now().After(deadline) {
				result.Truncated = true
				return
			}
			full := filepath.Join(dir, e.Name())
			rel := ToRelative(root, full)
			switch {
			case e.Type()&os.ModeSymlink != 0:
				continue
			case e.IsDir():
				if !skip[e.Name()] && (exclude == nil || !exclude(rel)) {
					walk(full)
				}
				continue
			case !e.Type().IsRegular():
				continue
			}
			if (include != nil && !include(rel)) || (exclude != nil && exclude(rel)) {
				continue
			}
			info, err := e.Info()
			if err != nil || info.Size() > maxSearchBytes {
				continue
			}
			raw, err := os.ReadFile(full)
			if err != nil || bytes.IndexByte(raw[:min(len(raw), sniffBytes)], 0) >= 0 {
				continue
			}
			text := string(raw)
			if !utf8.ValidString(text) {
				text = strings.ToValidUTF8(text, "�")
			}
			for i, line := range strings.Split(text, "\n") {
				var ranges [][2]int
				for _, m := range pattern.FindAllStringIndex(line, -1) {
					if m[1] > m[0] {
						ranges = append(ranges, [2]int{m[0], m[1]})
					}
				}
				if len(ranges) == 0 {
					continue
				}
				result.Matches = append(result.Matches, toMatch(rel, line, ranges, i+1))
				if len(result.Matches) >= in.Limit {
					result.Truncated = true
					return
				}
			}
		}
	}
	walk(root)
	return result, nil
}
