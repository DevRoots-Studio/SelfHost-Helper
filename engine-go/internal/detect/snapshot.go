// Package detect looks at a folder and proposes a plan to run it (09-detection-pipeline). It
// reads only manifests: no network, no running anything.
package detect

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
)

var skipDirs = map[string]bool{
	"node_modules": true, ".git": true, ".hg": true, ".svn": true, ".next": true, ".nuxt": true,
	".svelte-kit": true, ".turbo": true, ".cache": true, ".parcel-cache": true, ".output": true,
	"coverage": true, "__pycache__": true, ".venv": true, ".selfhost": true, "venv": true, "target": true,
}
var skipPaths = map[string]bool{"vendor/bundle": true}

const (
	maxFiles     = 20_000
	maxDepth     = 6
	maxTextBytes = 1024 * 1024
)

// Snapshot is a read-only view of a folder: its file index (POSIX paths, junk skipped) and
// small text reads that can't leave it.
type Snapshot struct {
	root       string
	Files      []string
	known      map[string]bool
	FolderName string
}

func NewSnapshot(root string) *Snapshot {
	s := &Snapshot{root: root, known: map[string]bool{}, FolderName: filepath.Base(root)}
	var walk func(dir, prefix string, depth int)
	walk = func(dir, prefix string, depth int) {
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if len(s.Files) >= maxFiles {
				return
			}
			rel := e.Name()
			if prefix != "" {
				rel = prefix + "/" + e.Name()
			}
			// Symlinks are skipped: they could point outside the folder.
			switch {
			case e.Type()&os.ModeSymlink != 0:
			case e.IsDir():
				if depth < maxDepth && !skipDirs[e.Name()] && !skipPaths[rel] {
					walk(filepath.Join(dir, e.Name()), rel, depth+1)
				}
			case e.Type().IsRegular():
				s.Files = append(s.Files, rel)
			}
		}
	}
	walk(root, "", 0)
	sort.Strings(s.Files)
	for _, f := range s.Files {
		s.known[f] = true
	}
	return s
}

func (s *Snapshot) Has(rel string) bool { return s.known[rel] }

// ReadText reads a small indexed file; "" and false when missing or too large.
func (s *Snapshot) ReadText(rel string) (string, bool) {
	if !s.known[rel] {
		return "", false
	}
	file := filepath.Join(s.root, filepath.FromSlash(rel))
	info, err := os.Stat(file)
	if err != nil || info.Size() > maxTextBytes {
		return "", false
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return "", false
	}
	return string(data), true
}

// ReadJSON parses an indexed JSON file into v; false when missing or invalid.
func (s *Snapshot) ReadJSON(rel string, v any) bool {
	text, ok := s.ReadText(rel)
	return ok && json.Unmarshal([]byte(text), v) == nil
}
