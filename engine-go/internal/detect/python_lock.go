package detect

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

// Poetry and Pipenv lockfiles (ADR-0047): uv can't read either, so their pinned versions become
// PEP 508 requirements that `uv pip install --no-deps` installs exactly as locked.

type lockResult struct {
	ok     bool
	specs  []string
	reason string
}

func lockFail(reason string) lockResult { return lockResult{reason: reason} }

// pinSpec is a requirement line; markers follow " ; " (the space matters after a URL).
func pinSpec(name, pin string, markers any) string {
	if m, ok := markers.(string); ok && strings.TrimSpace(m) != "" {
		return name + pin + " ; " + strings.TrimSpace(m)
	}
	return name + pin
}

func poetryMarkers(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	if t, ok := asTable(v); ok {
		if s, ok := t["main"].(string); ok {
			return s
		}
	}
	return ""
}

var markerPiece = regexp.MustCompile(`^(>=|<=|==|!=|>|<)(\d+(?:\.\d+)?)(\.\*)?$`)

// pythonMarker is a Poetry `python = "..."` constraint as a marker ("" if it isn't a plain range).
func pythonMarker(v any) string {
	r, ok := poetryPythonRange(v)
	if !ok {
		return ""
	}
	var parts []string
	for _, piece := range strings.Split(r, ",") {
		m := markerPiece.FindStringSubmatch(piece)
		if m == nil || m[3] != "" {
			return ""
		}
		parts = append(parts, fmt.Sprintf(`python_version %s "%s"`, m[1], m[2]))
	}
	return strings.Join(parts, " and ")
}

var orWord = regexp.MustCompile(`\bor\b`)

// andMarkers is `a AND b`, where "" means "always".
func andMarkers(a, b string) string {
	if a == "" {
		return b
	}
	if b == "" {
		return a
	}
	wrap := func(m string) string {
		if orWord.MatchString(m) {
			return "(" + m + ")"
		}
		return m
	}
	return wrap(a) + " and " + wrap(b)
}

type edge struct {
	name, marker string
	optional     bool
	extras       []string
}

// edgesOf is a dependency table's edges: strings, tables, or lists of tables; false when it
// can't be followed.
func edgesOf(table any, skipPython bool) ([]edge, bool) {
	if table == nil {
		return nil, true
	}
	t, ok := asTable(table)
	if !ok {
		return nil, false
	}
	names := make([]string, 0, len(t))
	for k := range t {
		names = append(names, k)
	}
	sort.Strings(names)
	var out []edge
	for _, raw := range names {
		if skipPython && strings.ToLower(raw) == "python" {
			continue
		}
		value := t[raw]
		variants, isList := asList(value)
		if !isList {
			variants = []any{value}
		}
		for _, v := range variants {
			switch x := v.(type) {
			case string:
				out = append(out, edge{name: normalizeName(raw)})
			case map[string]any:
				if x["path"] != nil || x["url"] != nil || x["platform"] != nil {
					return nil, false
				}
				marker := ""
				if m, ok := x["markers"].(string); ok {
					marker = strings.TrimSpace(m)
				}
				if x["python"] != nil {
					py := pythonMarker(x["python"])
					if py == "" {
						return nil, false
					}
					marker = andMarkers(marker, py)
				}
				opt, _ := x["optional"].(bool)
				out = append(out, edge{name: normalizeName(raw), marker: marker, optional: opt, extras: stringList(x["extras"])})
			default:
				return nil, false
			}
		}
	}
	return out, true
}

const maxAlternatives = 8

// mainSetOf walks an older Poetry lock (no groups or markers per package) from the pyproject's
// own dependencies: each package with its markers ("" when some path to it is unconditional).
func mainSetOf(byName map[string]map[string]any, roots any) (map[string]string, bool) {
	rootEdges, ok := edgesOf(roots, true)
	if !ok {
		return nil, false
	}
	type state struct{ alts, extras map[string]bool }
	states := map[string]*state{}
	var queue []string
	reach := func(e edge, parentAlts []string) bool {
		if _, ok := byName[e.name]; !ok {
			return false
		}
		st := states[e.name]
		changed := false
		if st == nil {
			st = &state{map[string]bool{}, map[string]bool{}}
			states[e.name] = st
			changed = true
		}
		for _, alt := range parentAlts {
			combined := andMarkers(alt, e.marker)
			if !st.alts[combined] {
				st.alts[combined] = true
				changed = true
			}
		}
		for _, x := range e.extras {
			if !st.extras[x] {
				st.extras[x] = true
				changed = true
			}
		}
		if len(st.alts) > maxAlternatives {
			return false
		}
		if changed {
			queue = append(queue, e.name)
		}
		return true
	}
	for _, e := range rootEdges {
		if e.optional {
			continue
		}
		if !reach(e, []string{""}) {
			return nil, false
		}
	}
	extraName := regexp.MustCompile(`[\s(\[<>=!~;]`)
	for guard := 0; len(queue) > 0; guard++ {
		if guard > 20000 {
			return nil, false
		}
		name := queue[0]
		queue = queue[1:]
		pkg, st := byName[name], states[name]
		edges, ok := edgesOf(pkg["dependencies"], false)
		if !ok {
			return nil, false
		}
		enabled := map[string]bool{}
		extrasTable, _ := asTable(pkg["extras"])
		for x := range st.extras {
			list, ok := asList(extrasTable[x])
			if !ok {
				continue
			}
			for _, item := range list {
				if s, ok := item.(string); ok {
					enabled[normalizeName(extraName.Split(s, 2)[0])] = true
				}
			}
		}
		alts := make([]string, 0, len(st.alts))
		for a := range st.alts {
			alts = append(alts, a)
		}
		sort.Strings(alts)
		for _, e := range edges {
			if e.optional && !enabled[e.name] {
				continue
			}
			if !reach(e, alts) {
				return nil, false
			}
		}
	}
	out := map[string]string{}
	for name, st := range states {
		if st.alts[""] {
			out[name] = ""
			continue
		}
		alts := make([]string, 0, len(st.alts))
		for a := range st.alts {
			alts = append(alts, a)
		}
		sort.Strings(alts)
		if len(alts) == 1 {
			out[name] = alts[0]
		} else {
			for i, a := range alts {
				alts[i] = "(" + a + ")"
			}
			out[name] = strings.Join(alts, " or ")
		}
	}
	return out, true
}

// parsePoetryLock is the packages of a poetry.lock the app itself needs (the main group).
// roots is the pyproject's [tool.poetry.dependencies], needed for locks older than Poetry 2.1.
func parsePoetryLock(text string, roots any) lockResult {
	doc, ok := parseTOML(text)
	if !ok {
		return lockFail("poetry.lock couldn't be read")
	}
	packages, ok := asList(doc.data["package"])
	if !ok {
		return lockFail("poetry.lock lists no packages")
	}
	var records []map[string]any
	for _, raw := range packages {
		r, ok := asTable(raw)
		_, nameOK := r["name"].(string)
		_, versionOK := r["version"].(string)
		if !ok || !nameOK || !versionOK {
			return lockFail("poetry.lock has a package without a name or version")
		}
		records = append(records, r)
	}
	grouped := true
	for _, r := range records {
		_, isList := asList(r["groups"])
		grouped = grouped && isList
	}
	var walked map[string]string
	if !grouped {
		if _, ok := asTable(roots); !ok {
			return lockFail("it's from an older Poetry and there's no [tool.poetry] section to read")
		}
		byName := map[string]map[string]any{}
		for _, r := range records {
			byName[normalizeName(r["name"].(string))] = r
		}
		if walked, ok = mainSetOf(byName, roots); !ok {
			return lockFail("it's from an older Poetry and its dependencies can't be worked out")
		}
	}
	specs := []string{}
	for _, r := range records {
		name := normalizeName(r["name"].(string))
		var markers any
		if walked != nil {
			m, in := walked[name]
			if !in {
				continue
			}
			if m != "" {
				markers = m
			}
		} else {
			groups, _ := asList(r["groups"])
			main := false
			for _, g := range groups {
				main = main || g == "main"
			}
			if opt, _ := r["optional"].(bool); !main || opt {
				continue
			}
			if m := poetryMarkers(r["markers"]); m != "" {
				markers = m
			}
		}
		source, isTable := asTable(r["source"])
		switch {
		case !isTable || source["type"] == nil:
			specs = append(specs, pinSpec(name, "=="+r["version"].(string), markers))
		case source["type"] == "git" && isString(source["url"]):
			ref := source["resolved_reference"]
			if ref == nil {
				ref = source["reference"]
			}
			refText, ok := ref.(string)
			if !ok {
				return lockFail(r["name"].(string) + " comes from git without a commit")
			}
			specs = append(specs, pinSpec(name, " @ git+"+source["url"].(string)+"@"+refText, markers))
		default:
			return lockFail(fmt.Sprintf("%s comes from a %s source", r["name"], jsString(source["type"])))
		}
	}
	return lockResult{ok: true, specs: specs}
}

func isString(v any) bool { _, ok := v.(string); return ok }

// jsString is String(v) as JavaScript writes it, for messages.
func jsString(v any) string {
	switch x := v.(type) {
	case string:
		return x
	case bool:
		return strconv.FormatBool(x)
	case int64:
		return strconv.FormatInt(x, 10)
	case float64:
		return strconv.FormatFloat(x, 'f', -1, 64)
	case nil:
		return "undefined"
	}
	return "[object Object]"
}

var exactPin = regexp.MustCompile(`^==\s*[^\s,]+$`)
var whitespace = regexp.MustCompile(`\s`)

// parsePipfileLock is the `default` packages of a Pipfile.lock (not `develop`).
func parsePipfileLock(text string) lockResult {
	keys, top, ok := orderedObject([]byte(text))
	_ = keys
	if !ok {
		var probe any
		if json.Unmarshal([]byte(text), &probe) != nil {
			return lockFail("Pipfile.lock couldn't be read")
		}
		return lockFail("Pipfile.lock lists no packages")
	}
	names, table, ok := orderedObject(top["default"])
	if !ok {
		return lockFail("Pipfile.lock lists no packages")
	}
	specs := []string{}
	for _, raw := range names {
		var entry map[string]any
		if json.Unmarshal(table[raw], &entry) != nil || entry == nil {
			return lockFail(raw + " has no details in Pipfile.lock")
		}
		name := normalizeName(raw)
		version, _ := entry["version"].(string)
		switch {
		case isString(entry["git"]):
			ref, ok := entry["ref"].(string)
			if !ok {
				return lockFail(raw + " comes from git without a commit")
			}
			specs = append(specs, pinSpec(name, " @ git+"+entry["git"].(string)+"@"+ref, entry["markers"]))
		case isString(entry["file"]) || isString(entry["path"]):
			return lockFail(raw + " comes from a file or path")
		case isString(entry["version"]) && exactPin.MatchString(version):
			if index, ok := entry["index"].(string); ok && index != "pypi" {
				return lockFail(raw + " comes from the " + index + " index")
			}
			specs = append(specs, pinSpec(name, whitespace.ReplaceAllString(version, ""), entry["markers"]))
		default:
			return lockFail(raw + " has no exact version in Pipfile.lock")
		}
	}
	return lockResult{ok: true, specs: specs}
}

var startsWithDigit = regexp.MustCompile(`^\d`)

// pipfileRequirements is a Pipfile's [packages] without a lock: plain version strings and
// {version, extras, markers} tables only; nil for git, path or custom-index entries.
func pipfileRequirements(doc *tomlDoc) ([]string, bool) {
	packages, ok := asTable(doc.get("packages"))
	if !ok {
		return nil, false
	}
	specs := []string{}
	for _, raw := range doc.order("packages") {
		name := normalizeName(raw)
		var entry map[string]any
		switch v := packages[raw].(type) {
		case string:
			entry = map[string]any{"version": v}
		case map[string]any:
			entry = v
		default:
			return nil, false
		}
		if truthy(entry["git"]) || truthy(entry["path"]) || truthy(entry["file"]) || truthy(entry["editable"]) || truthy(entry["index"]) {
			return nil, false
		}
		version := "*"
		if s, ok := entry["version"].(string); ok {
			version = strings.TrimSpace(s)
		}
		extras := stringList(entry["extras"])
		pin := version
		switch {
		case version == "*" || version == "":
			pin = ""
		case startsWithDigit.MatchString(version):
			pin = "==" + version
		}
		if len(extras) > 0 {
			name += "[" + strings.Join(extras, ",") + "]"
		}
		specs = append(specs, pinSpec(name, pin, entry["markers"]))
	}
	return specs, true
}

var (
	caretRange = regexp.MustCompile(`^\^\s*(\d+)(?:\.(\d+))?`)
	tildeRange = regexp.MustCompile(`^~\s*(\d+)\.(\d+)`)
	spaces     = regexp.MustCompile(`\s+`)
	minorOnly  = regexp.MustCompile(`^\d+\.\d+$`)
)

// poetryPythonRange is Poetry's version syntax (^3.11, ~3.10, 3.12.*) as a PEP 440 range.
func poetryPythonRange(v any) (string, bool) {
	s, ok := v.(string)
	if !ok {
		return "", false
	}
	s = strings.TrimSpace(s)
	if s == "" || strings.Contains(s, "||") {
		return "", false
	}
	if m := caretRange.FindStringSubmatch(s); m != nil {
		major, _ := strconv.Atoi(m[1])
		minor := m[2]
		if minor == "" {
			minor = "0"
		}
		return fmt.Sprintf(">=%s.%s,<%d", m[1], minor, major+1), true
	}
	if m := tildeRange.FindStringSubmatch(s); m != nil {
		minor, _ := strconv.Atoi(m[2])
		return fmt.Sprintf(">=%s.%s,<%s.%d", m[1], m[2], m[1], minor+1), true
	}
	return spaces.ReplaceAllString(s, ""), true
}

// pipfilePythonRange is a Pipfile's [requires] python_version = "3.11" as a range.
func pipfilePythonRange(requires any) (string, bool) {
	t, _ := asTable(requires)
	if v, ok := t["python_version"].(string); ok && minorOnly.MatchString(v) {
		return "==" + v + ".*", true
	}
	return "", false
}
