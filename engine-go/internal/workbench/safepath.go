// Package workbench is working on an app in place (16-v0-feature-parity): its files, and
// searching them. Every path stays inside the app's folder, also through symlinks.
package workbench

import (
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// PathError is a path that can't be used.
type PathError struct{ Message string }

func (e *PathError) Error() string { return e.Message }

var separators = regexp.MustCompile(`[\\/]+`)

func within(root, target string) bool {
	rel, err := filepath.Rel(root, target)
	if err != nil {
		return false
	}
	return rel == "." || (!strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel))
}

// realNearest is the nearest part of target that exists, resolved through symlinks.
func realNearest(target string) string {
	current := target
	for {
		if real, err := filepath.EvalSymlinks(current); err == nil {
			if abs, err := filepath.Abs(real); err == nil {
				return abs
			}
			return real
		}
		parent := filepath.Dir(current)
		if parent == current {
			return current
		}
		current = parent
	}
}

// ResolveInside turns a "/"-separated path relative to the app folder into an absolute one that
// is guaranteed to stay inside it, also through symlinks ("Path validation hardened").
func ResolveInside(root, relative string) (string, error) {
	var parts []string
	for _, p := range separators.Split(relative, -1) {
		if p != "" && p != "." {
			parts = append(parts, p)
		}
	}
	for _, p := range parts {
		if p == ".." {
			return "", &PathError{"Paths can't go outside the app folder"}
		}
		if strings.ContainsRune(p, 0) {
			return "", &PathError{"Invalid path"}
		}
	}
	base, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	target := filepath.Join(append([]string{base}, parts...)...)
	if !within(base, target) {
		return "", &PathError{"Paths can't go outside the app folder"}
	}
	if !within(realNearest(base), realNearest(target)) {
		return "", &PathError{"This path points outside the app folder"}
	}
	return target, nil
}

// ToRelative is the "/"-separated form of an absolute path inside root.
func ToRelative(root, absolute string) string {
	base, _ := filepath.Abs(root)
	rel, err := filepath.Rel(base, absolute)
	if err != nil || rel == "." {
		return ""
	}
	return filepath.ToSlash(rel)
}

// writable refuses Git's own folder: its config and hooks run commands, and the Git tab is the
// way to change a repository (ADR-0042).
func writable(root, target string) (string, error) {
	for _, part := range strings.Split(ToRelative(root, target), "/") {
		if strings.EqualFold(part, ".git") {
			return "", &PathError{"Git's own files can't be changed here"}
		}
	}
	return target, nil
}

var errExists = errors.New("exists")

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
