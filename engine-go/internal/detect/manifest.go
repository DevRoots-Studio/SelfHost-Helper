package detect

import (
	"bytes"
	"encoding/json"
	"regexp"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"
)

// tomlDoc is a parsed TOML file and its keys in document order: the TypeScript engine reads
// tables in that order (JavaScript objects keep it), and plans depend on it.
type tomlDoc struct {
	data map[string]any
	keys []toml.Key
}

func parseTOML(text string) (*tomlDoc, bool) {
	data := map[string]any{}
	md, err := toml.Decode(text, &data)
	if err != nil {
		return nil, false
	}
	return &tomlDoc{data: data, keys: md.Keys()}, true
}

func (s *Snapshot) readTOML(rel string) (*tomlDoc, bool) {
	text, ok := s.ReadText(rel)
	if !ok {
		return nil, false
	}
	return parseTOML(text)
}

// get is the value at a path of table keys (nil when missing or not a table on the way).
func (d *tomlDoc) get(path ...string) any {
	if d == nil {
		return nil
	}
	var cur any = d.data
	for _, p := range path {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil
		}
		cur = m[p]
	}
	return cur
}

// has reports whether a path is set (to anything but nothing).
func (d *tomlDoc) has(path ...string) bool { return d.get(path...) != nil }

// order is the keys of the table at path, in document order.
func (d *tomlDoc) order(path ...string) []string {
	table, ok := d.get(path...).(map[string]any)
	if !ok {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	for _, k := range d.keys {
		if len(k) != len(path)+1 {
			continue
		}
		match := true
		for i, p := range path {
			match = match && k[i] == p
		}
		name := k[len(path)]
		if match && !seen[name] {
			if _, in := table[name]; in {
				seen[name] = true
				out = append(out, name)
			}
		}
	}
	// Keys the metadata didn't list (none expected) keep a stable order.
	var rest []string
	for k := range table {
		if !seen[k] {
			rest = append(rest, k)
		}
	}
	sort.Strings(rest)
	return append(out, rest...)
}

// orderedObject reads a JSON object's keys in order, and its values.
func orderedObject(raw []byte) ([]string, map[string]json.RawMessage, bool) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil, nil, false
	}
	values := map[string]json.RawMessage{}
	var keys []string
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return nil, nil, false
		}
		key, _ := t.(string)
		var v json.RawMessage
		if err := dec.Decode(&v); err != nil {
			return nil, nil, false
		}
		if _, dup := values[key]; !dup {
			keys = append(keys, key)
		}
		values[key] = v
	}
	return keys, values, true
}

// asTable is a TOML or decoded value as a table.
func asTable(v any) (map[string]any, bool) {
	m, ok := v.(map[string]any)
	return m, ok
}

// asList is a TOML array (of values or of tables) as a list.
func asList(v any) ([]any, bool) {
	switch l := v.(type) {
	case []any:
		return l, true
	case []map[string]any:
		out := make([]any, len(l))
		for i, m := range l {
			out[i] = m
		}
		return out, true
	}
	return nil, false
}

func stringList(v any) []string {
	l, _ := asList(v)
	var out []string
	for _, x := range l {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// truthy is JavaScript's truthiness for decoded values.
func truthy(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case bool:
		return x
	case string:
		return x != ""
	case int64:
		return x != 0
	case float64:
		return x != 0 && x == x
	}
	return true
}

var nameSeparators = regexp.MustCompile(`[-_.]+`)

// normalizeName is a package name per PEP 503: Flask_SQLAlchemy is flask-sqlalchemy.
func normalizeName(name string) string {
	return nameSeparators.ReplaceAllString(strings.ToLower(strings.TrimSpace(name)), "-")
}
