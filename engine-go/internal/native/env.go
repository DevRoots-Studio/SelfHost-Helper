// Package native runs apps as native processes (ADR-0012, ADR-0013): install and build steps run
// in the engine, and the long-running process goes to the supervisor so it outlives the engine.
package native

import (
	"os"
	"path/filepath"
	"strings"
)

// WithPath prepends dirs to PATH, folding Windows' `Path`/`PATH` spellings into one `PATH`.
func WithPath(env map[string]string, dirs []string) map[string]string {
	out := make(map[string]string, len(env)+1)
	existing := ""
	for k, v := range env {
		if strings.EqualFold(k, "PATH") {
			if existing == "" {
				existing = v
			}
			continue
		}
		out[k] = v
	}
	var parts []string
	for _, p := range append(append([]string{}, dirs...), filepath.SplitList(existing)...) {
		if p != "" {
			parts = append(parts, p)
		}
	}
	out["PATH"] = strings.Join(parts, string(os.PathListSeparator))
	return out
}

// BaseEnv is what steps and apps start from: the engine's environment minus its own settings.
func BaseEnv() map[string]string {
	out := map[string]string{}
	for _, kv := range os.Environ() {
		k, v, ok := strings.Cut(kv, "=")
		// Windows keeps per-drive folders as "=C:=C:\…"; they aren't settings.
		if !ok || k == "" || strings.HasPrefix(k, "SELFHOST_") {
			continue
		}
		out[k] = v
	}
	return out
}

// merge layers maps, later ones winning.
func merge(maps ...map[string]string) map[string]string {
	out := map[string]string{}
	for _, m := range maps {
		for k, v := range m {
			out[k] = v
		}
	}
	return out
}
