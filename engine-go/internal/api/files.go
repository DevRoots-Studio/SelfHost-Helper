package api

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/workbench"
)

var (
	drive      = regexp.MustCompile(`^[a-zA-Z]:`)
	escapeGlob = regexp.MustCompile(`(^|[,\s])(/|[a-zA-Z]:)|\.\.`)
)

// filePath is a path inside the app folder: relative, at most 1000 characters.
func filePath(r *Request, key string, required bool) (string, error) {
	raw, ok := r.Input[key]
	if !ok {
		if required {
			return "", invalid(key + " is required")
		}
		return "", nil
	}
	var p string
	if json.Unmarshal(raw, &p) != nil || utf16Len(p) > 1000 {
		return "", invalid(key + " must be a path of at most 1000 characters")
	}
	if strings.HasPrefix(p, "/") || drive.MatchString(p) {
		return "", invalid("Path must be relative")
	}
	return p, nil
}

func (s *Server) filesRoutes() []route {
	w := s.Workbench
	read, write := perm(contract.FilesRead), perm(contract.FilesWrite)
	return []route{
		{"GET", "/services/{id}/files", read, func(r *Request) (any, error) {
			p, err := filePath(r, "path", false)
			if err != nil {
				return nil, err
			}
			return w.List(r.Ctx, *r.Caller, str(r, "id"), p)
		}},
		{"GET", "/services/{id}/files/content", read, func(r *Request) (any, error) {
			p, err := filePath(r, "path", true)
			if err != nil {
				return nil, err
			}
			return w.Read(r.Ctx, *r.Caller, str(r, "id"), p)
		}},
		{"PUT", "/services/{id}/files/content", write, func(r *Request) (any, error) {
			p, err := filePath(r, "path", true)
			if err != nil {
				return nil, err
			}
			var in struct {
				Content            *string `json:"content"`
				ExpectedModifiedAt *int64  `json:"expectedModifiedAt"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			if in.Content == nil || utf16Len(*in.Content) > 5_000_000 {
				return nil, invalid("content must be text of at most 5,000,000 characters")
			}
			return w.Write(r.Ctx, *r.Caller, str(r, "id"), p, *in.Content, in.ExpectedModifiedAt)
		}},
		{"POST", "/services/{id}/files", write, func(r *Request) (any, error) {
			p, err := filePath(r, "path", true)
			if err != nil {
				return nil, err
			}
			kind := str(r, "kind")
			if kind != "file" && kind != "directory" {
				return nil, invalid("kind must be file or directory")
			}
			return w.Create(r.Ctx, *r.Caller, str(r, "id"), p, kind)
		}},
		{"POST", "/services/{id}/files/rename", write, func(r *Request) (any, error) {
			from, err := filePath(r, "from", true)
			if err != nil {
				return nil, err
			}
			to, err := filePath(r, "to", true)
			if err != nil {
				return nil, err
			}
			return w.Rename(r.Ctx, *r.Caller, str(r, "id"), from, to)
		}},
		{"DELETE", "/services/{id}/files", write, func(r *Request) (any, error) {
			p, err := filePath(r, "path", true)
			if err != nil {
				return nil, err
			}
			gone, err := w.Remove(r.Ctx, *r.Caller, str(r, "id"), p)
			return map[string]string{"path": gone}, err
		}},
		{"POST", "/services/{id}/files/search", read, func(r *Request) (any, error) {
			in := workbench.SearchInput{Limit: 2000}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			if n := utf16Len(in.Query); n < 1 || n > 500 {
				return nil, invalid("query must be 1–500 characters")
			}
			if in.Limit < 1 || in.Limit > 5000 {
				return nil, invalid("limit must be 1–5000")
			}
			for _, g := range []string{in.Include, in.Exclude} {
				if utf16Len(g) > 500 || escapeGlob.MatchString(g) {
					return nil, invalid("Globs are relative to the app folder")
				}
			}
			return w.Search(r.Ctx, *r.Caller, str(r, "id"), in)
		}},
	}
}
