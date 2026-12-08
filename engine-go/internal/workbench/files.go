package workbench

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

const (
	// MaxEditableBytes: larger files open read-only ("too large to edit here").
	MaxEditableBytes = 2 * 1024 * 1024
	sniffBytes       = 8000
	maxEntries       = 5000
)

// Entry is one item of a folder.
type Entry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	Kind       string `json:"kind"` // file | directory
	Size       int64  `json:"size"`
	ModifiedAt int64  `json:"modifiedAt"`
}

// Listing is one folder level, folders first.
type Listing struct {
	Path    string  `json:"path"`
	Entries []Entry `json:"entries"`
}

// Content is a file opened for editing; Content is nil when it's binary or too large.
type Content struct {
	Path       string  `json:"path"`
	Content    *string `json:"content"`
	Binary     bool    `json:"binary"`
	TooLarge   bool    `json:"tooLarge"`
	Size       int64   `json:"size"`
	ModifiedAt int64   `json:"modifiedAt"`
}

// Stat is a file after a change.
type Stat struct {
	Path       string `json:"path"`
	Size       int64  `json:"size"`
	ModifiedAt int64  `json:"modifiedAt"`
}

// Service is the workbench of a workspace's apps.
type Service struct {
	DB *db.DB
	// Ripgrep is the managed or the computer's ripgrep ("" when there's neither).
	Ripgrep func() string
}

func fail(code, msg string) error { return &projects.Error{Code: code, Message: msg} }

// app is the service a call is about, and its folder.
func (s *Service) app(ctx context.Context, c projects.Caller, id string) (*db.ServiceRow, string, error) {
	row, err := db.GetService(ctx, s.DB, c.WorkspaceID, id)
	if err != nil {
		return nil, "", err
	}
	if row == nil {
		return nil, "", fail("NOT_FOUND", "App not found")
	}
	root, err := filepath.Abs(row.Source.Path)
	return row, root, err
}

func (s *Service) audit(ctx context.Context, c projects.Caller, action, target string, meta map[string]any) error {
	return db.AppendAudit(ctx, s.DB, db.Audit{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ActorUserID: c.UserID,
		ActorDevID: c.DeviceID, Action: action, Target: target, Metadata: meta, At: nowMs()})
}

// fsError says what went wrong with a file in the API's words.
func fsError(err error) error {
	var pe *PathError
	var api *projects.Error
	switch {
	case errors.As(err, &api):
		return err
	case errors.As(err, &pe):
		return fail("BAD_REQUEST", pe.Message)
	case errors.Is(err, fs.ErrNotExist):
		return fail("NOT_FOUND", "That file or folder doesn't exist")
	case errors.Is(err, fs.ErrExist), errors.Is(err, errExists):
		return fail("CONFLICT", "Something with that name already exists")
	case errors.Is(err, fs.ErrPermission):
		return fail("FORBIDDEN", "The engine isn't allowed to change that file")
	case errors.Is(err, syscall.ENOTEMPTY), errors.Is(err, syscall.EBUSY), isSharingViolation(err):
		return fail("CONFLICT", "That file is in use. Stop the app and try again.")
	}
	return err
}

func statOf(root, abs string, info fs.FileInfo) Stat {
	return Stat{Path: ToRelative(root, abs), Size: info.Size(), ModifiedAt: info.ModTime().UnixMilli()}
}

var names = collate.New(language.Und, collate.Loose, collate.Numeric)

// List is one folder level, folders first, names in natural order.
func (s *Service) List(ctx context.Context, c projects.Caller, id, relative string) (Listing, error) {
	_, root, err := s.app(ctx, c, id)
	if err != nil {
		return Listing{}, err
	}
	dir, err := ResolveInside(root, relative)
	if err != nil {
		return Listing{}, fsError(err)
	}
	dirents, err := os.ReadDir(dir)
	if err != nil {
		return Listing{}, fsError(err)
	}
	if len(dirents) > maxEntries {
		dirents = dirents[:maxEntries]
	}
	entries := []Entry{}
	for _, d := range dirents {
		abs := filepath.Join(dir, d.Name())
		info, err := os.Stat(abs)
		if err != nil {
			continue // a broken link, or gone meanwhile
		}
		e := Entry{Name: d.Name(), Path: ToRelative(root, abs), Kind: "file", Size: info.Size(), ModifiedAt: info.ModTime().UnixMilli()}
		if info.IsDir() {
			e.Kind, e.Size = "directory", 0
		}
		entries = append(entries, e)
	}
	sort.SliceStable(entries, func(i, j int) bool {
		if entries[i].Kind != entries[j].Kind {
			return entries[i].Kind == "directory"
		}
		return names.CompareString(entries[i].Name, entries[j].Name) < 0
	})
	return Listing{Path: ToRelative(root, dir), Entries: entries}, nil
}

// Read opens a file for editing.
func (s *Service) Read(ctx context.Context, c projects.Caller, id, relative string) (Content, error) {
	_, root, err := s.app(ctx, c, id)
	if err != nil {
		return Content{}, err
	}
	file, err := ResolveInside(root, relative)
	if err != nil {
		return Content{}, fsError(err)
	}
	info, err := os.Stat(file)
	if err != nil {
		return Content{}, fsError(err)
	}
	if info.IsDir() {
		return Content{}, fail("BAD_REQUEST", "That's a folder")
	}
	st := statOf(root, file, info)
	out := Content{Path: st.Path, Size: st.Size, ModifiedAt: st.ModifiedAt}
	if info.Size() > MaxEditableBytes {
		out.TooLarge = true
		return out, nil
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return Content{}, fsError(err)
	}
	if bytes.IndexByte(raw[:min(len(raw), sniffBytes)], 0) >= 0 {
		out.Binary = true
		return out, nil
	}
	text := strings.ToValidUTF8(string(raw), "�")
	out.Content = &text
	return out, nil
}

// Write saves a text file; with expectedModifiedAt, it refuses when the file changed meanwhile.
func (s *Service) Write(ctx context.Context, c projects.Caller, id, relative, content string, expectedModifiedAt *int64) (Stat, error) {
	row, root, err := s.app(ctx, c, id)
	if err != nil {
		return Stat{}, err
	}
	file, err := ResolveInside(root, relative)
	if err == nil {
		file, err = writable(root, file)
	}
	if err != nil {
		return Stat{}, fsError(err)
	}
	if expectedModifiedAt != nil {
		if info, err := os.Stat(file); err == nil && info.ModTime().UnixMilli() != *expectedModifiedAt {
			return Stat{}, &projects.Error{Code: "CONFLICT", Message: "This file changed on disk since you opened it",
				Data: map[string]any{"reason": "CHANGED_ON_DISK"}}
		}
	}
	if err := os.WriteFile(file, []byte(content), 0o666); err != nil {
		return Stat{}, fsError(err)
	}
	info, err := os.Stat(file)
	if err != nil {
		return Stat{}, fsError(err)
	}
	st := statOf(root, file, info)
	return st, s.audit(ctx, c, "files.saved", row.ID, map[string]any{"path": st.Path})
}

// Create makes an empty file or a folder (and the folders above it).
func (s *Service) Create(ctx context.Context, c projects.Caller, id, relative, kind string) (Stat, error) {
	row, root, err := s.app(ctx, c, id)
	if err != nil {
		return Stat{}, err
	}
	target, err := ResolveInside(root, relative)
	if err == nil {
		target, err = writable(root, target)
	}
	if err == nil && target == root {
		err = &PathError{"Enter a name"}
	}
	if err != nil {
		return Stat{}, fsError(err)
	}
	if err := os.MkdirAll(filepath.Dir(target), 0o777); err != nil {
		return Stat{}, fsError(err)
	}
	if kind == "directory" {
		err = os.Mkdir(target, 0o777)
	} else {
		var f *os.File
		if f, err = os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o666); err == nil {
			err = f.Close()
		}
	}
	if err != nil {
		return Stat{}, fsError(err)
	}
	info, err := os.Stat(target)
	if err != nil {
		return Stat{}, fsError(err)
	}
	st := statOf(root, target, info)
	return st, s.audit(ctx, c, "files.created", row.ID, map[string]any{"path": st.Path, "kind": kind})
}

// Rename moves a file or folder inside the app folder; changing only a name's letter case is
// allowed on disks that ignore case.
func (s *Service) Rename(ctx context.Context, c projects.Caller, id, from, to string) (Stat, error) {
	row, root, err := s.app(ctx, c, id)
	if err != nil {
		return Stat{}, err
	}
	source, err := ResolveInside(root, from)
	if err == nil {
		source, err = writable(root, source)
	}
	var target string
	if err == nil {
		target, err = ResolveInside(root, to)
	}
	if err == nil {
		target, err = writable(root, target)
	}
	if err == nil && (source == root || target == root) {
		err = &PathError{"The app folder itself can't be renamed"}
	}
	if err == nil && exists(target) && !strings.EqualFold(source, target) {
		err = errExists
	}
	if err == nil {
		err = os.MkdirAll(filepath.Dir(target), 0o777)
	}
	if err == nil {
		err = os.Rename(source, target)
	}
	if err != nil {
		return Stat{}, fsError(err)
	}
	info, err := os.Stat(target)
	if err != nil {
		return Stat{}, fsError(err)
	}
	st := statOf(root, target, info)
	return st, s.audit(ctx, c, "files.renamed", row.ID, map[string]any{"from": ToRelative(root, source), "to": st.Path})
}

// Remove deletes a file or a folder with everything in it.
func (s *Service) Remove(ctx context.Context, c projects.Caller, id, relative string) (string, error) {
	row, root, err := s.app(ctx, c, id)
	if err != nil {
		return "", err
	}
	target, err := ResolveInside(root, relative)
	if err == nil {
		target, err = writable(root, target)
	}
	if err == nil && target == root {
		err = &PathError{"The app folder itself can't be deleted here"}
	}
	if err == nil {
		_, err = os.Lstat(target)
	}
	if err == nil {
		err = os.RemoveAll(target)
	}
	if err != nil {
		return "", fsError(err)
	}
	rel := ToRelative(root, target)
	return rel, s.audit(ctx, c, "files.deleted", row.ID, map[string]any{"path": rel})
}
