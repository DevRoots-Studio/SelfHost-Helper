package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

var styleKey = regexp.MustCompile(`^[a-z0-9-]{1,32}$`)

// optString reads an optional, nullable string field, checked by valid (nil = any string).
func optString(r *Request, key string, valid func(string) error) (projects.Optional[string], error) {
	raw, ok := r.Input[key]
	if !ok {
		return projects.Optional[string]{}, nil
	}
	if string(raw) == "null" {
		return projects.Optional[string]{Set: true, Null: true}, nil
	}
	var v string
	if err := json.Unmarshal(raw, &v); err != nil {
		return projects.Optional[string]{}, invalid(key + " must be a string")
	}
	if valid != nil {
		if err := valid(v); err != nil {
			return projects.Optional[string]{}, err
		}
	}
	return projects.Optional[string]{Set: true, Value: v}, nil
}

func notNull[T any](o projects.Optional[T], key string) error {
	if o.Null {
		return invalid(key + " can't be null")
	}
	return nil
}

func isStyleKey(key string) func(string) error {
	return func(v string) error {
		if !styleKey.MatchString(v) {
			return invalid(key + " must be a palette key")
		}
		return nil
	}
}

func isID(key string) func(string) error {
	return func(v string) error {
		if v == "" || len(v) > 64 {
			return invalid(key + " must be an id")
		}
		return nil
	}
}

// trimmedName checks a trimmed name of 1–max characters (zod's trim().min().max(), in UTF-16 units).
func trimmedName(key string, max int) func(string) error {
	return func(v string) error {
		n := utf16Len(contract.Trim(v))
		if n < 1 || n > max {
			return invalid(fmt.Sprintf("%s must be 1–%d characters", key, max))
		}
		return nil
	}
}

func utf16Len(s string) int {
	n := 0
	for _, r := range s {
		if r >= 0x10000 {
			n += 2
		} else {
			n++
		}
	}
	return n
}

func (s *Server) manageRoutes() []route {
	return []route{
		{"PATCH", "/projects/{id}", perm(contract.ProjectEdit), s.updateProject},
		{"DELETE", "/projects/{id}", perm(contract.ProjectDelete), func(r *Request) (any, error) {
			return s.Projects.Delete(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"GET", "/categories", perm(contract.ProjectView), func(r *Request) (any, error) {
			return s.Projects.ListCategories(r.Ctx, *r.Caller)
		}},
		{"POST", "/categories", perm(contract.ProjectEdit), func(r *Request) (any, error) {
			name, err := optString(r, "name", trimmedName("name", 40))
			if err != nil {
				return nil, err
			}
			if !name.Set || name.Null {
				return nil, invalid("name is required")
			}
			color, err := optString(r, "color", isStyleKey("color"))
			if err != nil {
				return nil, err
			}
			if !color.Set {
				return nil, invalid("color is required")
			}
			var c *string
			if !color.Null {
				c = &color.Value
			}
			return s.Projects.CreateCategory(r.Ctx, *r.Caller, contract.Trim(name.Value), c)
		}},
		{"PATCH", "/categories/{id}", perm(contract.ProjectEdit), func(r *Request) (any, error) {
			in := projects.CategoryPatch{ID: str(r, "id")}
			var err error
			if in.Name, err = optString(r, "name", trimmedName("name", 40)); err != nil {
				return nil, err
			}
			if err := notNull(in.Name, "name"); err != nil {
				return nil, err
			}
			in.Name.Value = contract.Trim(in.Name.Value)
			if in.Color, err = optString(r, "color", isStyleKey("color")); err != nil {
				return nil, err
			}
			if raw, ok := r.Input["sortOrder"]; ok {
				var n int
				if json.Unmarshal(raw, &n) != nil || n < 0 {
					return nil, invalid("sortOrder must be a whole number, 0 or more")
				}
				in.SortOrder = projects.Optional[int]{Set: true, Value: n}
			}
			return s.Projects.UpdateCategory(r.Ctx, *r.Caller, in)
		}},
		{"DELETE", "/categories/{id}", perm(contract.ProjectEdit), func(r *Request) (any, error) {
			return s.Projects.DeleteCategory(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"GET", "/services/{id}/env", perm(contract.EnvView), func(r *Request) (any, error) {
			return s.Projects.Env(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"PUT", "/services/{id}/env", perm(contract.EnvEdit), func(r *Request) (any, error) {
			var in struct {
				Vars []contract.EnvInput `json:"vars"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			if err := checkEnv(in.Vars); err != nil {
				return nil, err
			}
			return s.Projects.SetEnv(r.Ctx, *r.Caller, str(r, "id"), in.Vars)
		}},
		{"GET", "/events", perm(contract.ViewWorkspace), func(r *Request) (any, error) {
			return &eventStream{}, nil
		}},
	}
}

// checkEnv validates settings as the contract's EnvInput does: valid, unique keys, at most 500.
func checkEnv(vars []contract.EnvInput) error {
	if vars == nil {
		return invalid("vars is required")
	}
	if len(vars) > 500 {
		return invalid("at most 500 settings")
	}
	seen := map[string]bool{}
	for _, v := range vars {
		if !contract.ValidEnvKey(v.Key) {
			return invalid("invalid setting name: " + v.Key)
		}
		if seen[v.Key] {
			return invalid("setting names must be unique")
		}
		seen[v.Key] = true
		if v.Value != nil && utf16Len(*v.Value) > 32_768 {
			return invalid("a setting's value is too long")
		}
	}
	return nil
}

func (s *Server) updateProject(r *Request) (any, error) {
	in := projects.ProjectPatch{ID: str(r, "id")}
	var err error
	if in.Name, err = optString(r, "name", trimmedName("name", 80)); err != nil {
		return nil, err
	}
	if err := notNull(in.Name, "name"); err != nil {
		return nil, err
	}
	in.Name.Value = contract.Trim(in.Name.Value)
	if in.Description, err = optString(r, "description", func(v string) error {
		if utf16Len(v) > 10_000 {
			return invalid("description is too long")
		}
		return nil
	}); err != nil {
		return nil, err
	}
	if in.Color, err = optString(r, "color", isStyleKey("color")); err != nil {
		return nil, err
	}
	if in.Icon, err = optString(r, "icon", isStyleKey("icon")); err != nil {
		return nil, err
	}
	if in.CategoryID, err = optString(r, "categoryId", isID("categoryId")); err != nil {
		return nil, err
	}
	return s.Projects.Update(r.Ctx, *r.Caller, in)
}

// eventStream is the events.stream procedure's answer: served as server-sent events the way
// oRPC sends an event iterator (an initial comment, keep-alive comments every 5 s, each event
// as a "message" with its JSON as data).
type eventStream struct{}

const (
	keepAlive  = 5 * time.Second
	recheck    = 15 * time.Second
	maxPending = 1000
)

func (s *Server) streamEvents(w http.ResponseWriter, req *http.Request, r *Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, fail("INTERNAL_SERVER_ERROR", "Streaming isn't supported here"))
		return
	}
	viewer := events.Viewer{WorkspaceID: r.Caller.WorkspaceID, IsOwner: r.Member.IsOwner, Permissions: r.Member.Permissions}
	token := ""
	if m := bearer.FindStringSubmatch(req.Header.Get("authorization")); m != nil {
		token = m[1]
	}
	pending := make(chan events.Event, maxPending)
	overflow := make(chan struct{})
	var once sync.Once
	current := viewer
	off := s.Events.Subscribe(func(e events.Event) {
		select {
		case pending <- e:
		default:
			// A client this far behind is disconnected; it reconnects and reloads.
			once.Do(func() { close(overflow) })
		}
	})
	defer off()

	h := w.Header()
	h.Set("content-type", "text/event-stream")
	h.Set("cache-control", "no-cache")
	w.WriteHeader(http.StatusOK)
	write := func(s string) bool {
		if _, err := w.Write([]byte(s)); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	if !write(": \n\n") {
		return
	}
	ping := time.NewTicker(keepAlive)
	defer ping.Stop()
	check := time.NewTicker(recheck)
	defer check.Stop()
	for {
		select {
		case <-req.Context().Done():
			return
		case <-overflow:
			write("event: done\n\n")
			return
		case <-check.C:
			// The token's expiry ends the stream; permission changes apply within a recheck.
			p, ok := s.Auth.Authenticate(token)
			if !ok || p.UserID != r.Caller.UserID {
				write("event: done\n\n")
				return
			}
			m, err := s.Auth.PermissionsOf(r.Ctx, p)
			if err != nil {
				write("event: done\n\n")
				return
			}
			current = events.Viewer{WorkspaceID: p.WorkspaceID, IsOwner: m.IsOwner, Permissions: m.Permissions}
		case <-ping.C:
			if !write(": \n\n") {
				return
			}
		case e := <-pending:
			if !events.VisibleTo(current, e) {
				continue
			}
			data, err := json.Marshal(e)
			if err != nil {
				continue
			}
			if !write("event: message\ndata: " + string(data) + "\n\n") {
				return
			}
		}
	}
}
