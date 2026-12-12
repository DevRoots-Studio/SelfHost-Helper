// Package api serves the engine's API over HTTP the way the TypeScript engine's oRPC OpenAPI
// handler does (05-api-and-transport): the contract's method and path per procedure, the input as
// the JSON body (or the query for GET) with path parameters merged in, the output as the JSON
// body, and errors as `{defined, code, status, message, data}`.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/backups"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/domains"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/remote"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tunnels"
	"io"
	"net"
	"net/http"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/auth"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/automation"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/onboarding"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/stats"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/team"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/toolchain"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/workbench"
)

// APIVersion is the contract version this engine serves (packages/contracts api/version.ts).
var APIVersion = struct {
	Major int `json:"major"`
	Minor int `json:"minor"`
}{1, 1}

// Error is an oRPC error.
type Error struct {
	Code    string
	Message string
	Data    any
}

func (e *Error) Error() string { return e.Message }

var statuses = map[string]int{
	"BAD_REQUEST": 400, "UNAUTHORIZED": 401, "FORBIDDEN": 403, "NOT_FOUND": 404, "METHOD_NOT_SUPPORTED": 405,
	"CONFLICT": 409, "PRECONDITION_FAILED": 412, "UNPROCESSABLE_CONTENT": 422, "TOO_MANY_REQUESTS": 429,
	"INTERNAL_SERVER_ERROR": 500, "NOT_IMPLEMENTED": 501, "SERVICE_UNAVAILABLE": 503,
}

func fail(code, message string) error { return &Error{Code: code, Message: message} }

// Transport is how a request reached the engine: only the per-user pipe counts as local (ADR-0010).
type Transport string

const (
	Local   Transport = "local"
	Network Transport = "network"
)

// Access is a procedure's access rule (ADR-0009). Deny by default: every route names one.
type Access struct {
	Kind        string // public | local | authenticated | permission
	Permissions uint64
	AllowLocal  bool
	// Guessable public procedures (codes) turn away network callers that keep getting them wrong.
	Guessable bool
}

// Request is what a handler gets.
type Request struct {
	Ctx    context.Context
	Input  map[string]json.RawMessage
	Raw    []byte
	Caller *projects.Caller
	Member auth.Member
}

// Bind decodes the whole input into v.
func (r *Request) Bind(v any) error {
	raw, _ := json.Marshal(r.Input)
	if err := json.Unmarshal(raw, v); err != nil {
		return invalid(err.Error())
	}
	return nil
}

func invalid(detail string) error {
	return &Error{Code: "BAD_REQUEST", Message: "Input validation failed", Data: map[string]any{"issues": []map[string]any{{"message": detail}}}}
}

type handler func(r *Request) (any, error)

type route struct {
	method, pattern string
	access          Access
	handle          handler
}

// Server is the HTTP API.
type Server struct {
	Version  string
	Auth     *auth.Service
	Projects *projects.Service
	Events   *events.Bus
	LogsDir  func(serviceID string) string
	Team     *team.Service
	// Onboarding is the first-run guide; nil leaves its procedures unserved.
	Onboarding *onboarding.Service
	Toolchain  *toolchain.Service
	Stats      *stats.Service
	Terminal   *projects.Terminal
	Automation *automation.Service
	Workbench  *workbench.Service
	Git        *workbench.Git
	Backups    *backups.Service
	Domains    *domains.Service
	Tunnels    *tunnels.Service
	Remote     *remote.Service
	Shutdown   func()
	Log        func(string)

	limiterOnce sync.Once
	limiter     *attemptLimiter
}

// Handler serves the API for one transport.
func (s *Server) Handler(t Transport) http.Handler {
	mux := http.NewServeMux()
	all := append(s.routes(), s.manageRoutes()...)
	if s.Team != nil {
		all = append(all, s.teamRoutes()...)
	}
	if s.Onboarding != nil {
		all = append(all, s.onboardingRoutes()...)
	}
	if s.Terminal != nil {
		all = append(all, s.terminalRoutes()...)
	}
	if s.Remote != nil {
		all = append(all, s.remoteRoutes()...)
	}
	if s.Tunnels != nil {
		all = append(all, s.tunnelRoutes()...)
	}
	if s.Domains != nil {
		all = append(all, s.domainRoutes()...)
	}
	if s.Backups != nil {
		all = append(all, s.backupRoutes()...)
	}
	if s.Git != nil {
		all = append(all, s.gitRoutes()...)
	}
	if s.Workbench != nil {
		all = append(all, s.filesRoutes()...)
	}
	if s.Automation != nil {
		all = append(all, s.automationRoutes()...)
		mux.HandleFunc("POST /hooks/{id}", s.webhook)
	}
	if s.Stats != nil {
		all = append(all,
			route{"GET", "/services/{id}/stats", perm(contract.MetricsView), func(r *Request) (any, error) {
				id := str(r, "id")
				if err := s.Projects.Check(r.Ctx, *r.Caller, id); err != nil {
					return nil, err
				}
				drivers, err := db.ServiceDrivers(r.Ctx, s.Projects.DB)
				if err != nil {
					return nil, err
				}
				return s.Stats.Get(r.Caller.WorkspaceID, id, drivers[id]), nil
			}},
			route{"GET", "/services/{id}/stats/history", perm(contract.MetricsView), func(r *Request) (any, error) {
				id, rng := str(r, "id"), str(r, "range")
				if _, ok := stats.Ranges[rng]; !ok {
					return nil, invalid("range must be 1h, 24h, 7d or 30d")
				}
				if err := s.Projects.Check(r.Ctx, *r.Caller, id); err != nil {
					return nil, err
				}
				if s.Stats.Recorder == nil {
					return stats.History{Range: rng, Resolution: "minute", Points: []stats.Point{}}, nil
				}
				return s.Stats.Recorder.Read(r.Ctx, r.Caller.WorkspaceID, id, rng)
			}})
	}
	if s.Toolchain != nil {
		// Read-only facts about this computer: members who can view the workspace, or this
		// computer's user over the local pipe.
		access := Access{Kind: "permission", Permissions: contract.ViewWorkspace, AllowLocal: true}
		all = append(all,
			route{"GET", "/toolchain", access, func(r *Request) (any, error) { return s.Toolchain.Get(r.Ctx), nil }},
			route{"POST", "/toolchain/refresh", access, func(r *Request) (any, error) { return s.Toolchain.Refresh(r.Ctx), nil }})
	}
	for _, rt := range all {
		rt := rt
		mux.HandleFunc(rt.method+" "+rt.pattern, func(w http.ResponseWriter, req *http.Request) {
			s.serve(w, req, t, rt)
		})
	}
	mux.HandleFunc("/", func(w http.ResponseWriter, req *http.Request) {
		// Every path a client calls is in the contract: one this engine doesn't serve yet answers
		// plainly (ADR-0060's milestones) rather than "not found".
		writeError(w, fail("NOT_IMPLEMENTED", "This engine doesn't do that yet"))
	})
	return mux
}

var bearer = regexp.MustCompile(`(?i)^Bearer\s+(\S+)$`)

func (s *Server) serve(w http.ResponseWriter, req *http.Request, t Transport, rt route) {
	defer func() {
		if p := recover(); p != nil {
			s.Log(fmt.Sprintf("%s %s panicked: %v", req.Method, req.URL.Path, p))
			writeError(w, fail("INTERNAL_SERVER_ERROR", "Internal server error"))
		}
	}()
	r := &Request{Ctx: req.Context(), Input: map[string]json.RawMessage{}}
	// Input: the JSON body, or the query for GET; path parameters merge in.
	if req.Method == http.MethodGet {
		for k, v := range req.URL.Query() {
			if len(v) > 0 {
				raw, _ := json.Marshal(v[len(v)-1])
				r.Input[k] = raw
			}
		}
	} else {
		body, err := io.ReadAll(io.LimitReader(req.Body, 16<<20))
		if err != nil {
			writeError(w, invalid("unreadable body"))
			return
		}
		r.Raw = body
		if len(strings.TrimSpace(string(body))) > 0 {
			var obj map[string]json.RawMessage
			if err := json.Unmarshal(body, &obj); err != nil {
				writeError(w, invalid("the body must be a JSON object"))
				return
			}
			r.Input = obj
		}
	}
	for _, name := range pathParams.FindAllStringSubmatch(rt.pattern, -1) {
		raw, _ := json.Marshal(req.PathValue(name[1]))
		r.Input[name[1]] = raw
	}
	address := ""
	if rt.access.Kind == "public" && rt.access.Guessable && t == Network {
		s.limiterOnce.Do(func() { s.limiter = newAttemptLimiter(10, 10*time.Minute) })
		address = req.RemoteAddr
		if host, _, err := net.SplitHostPort(address); err == nil {
			address = host
		}
		if wait := s.limiter.retryAfter(address); wait > 0 {
			writeError(w, &Error{Code: "TOO_MANY_REQUESTS",
				Message: fmt.Sprintf("Too many wrong codes from this address. Try again in %d min.", (wait+59)/60),
				Data:    map[string]any{"retryAfterSeconds": wait}})
			return
		}
	}
	if err := s.authorize(r, req, t, rt.access); err != nil {
		writeError(w, err)
		return
	}
	out, err := rt.handle(r)
	if err != nil {
		// A wrong or malformed code, as opposed to e.g. a database error.
		if code := codeOf(err); address != "" && (code == "UNAUTHORIZED" || code == "BAD_REQUEST") {
			s.limiter.fail(address)
		}
		writeError(w, err)
		return
	}
	if _, ok := out.(*eventStream); ok {
		s.streamEvents(w, req, r)
		return
	}
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(http.StatusOK)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	_ = enc.Encode(out)
}

var pathParams = regexp.MustCompile(`\{(\w+)\}`)

func (s *Server) authorize(r *Request, req *http.Request, t Transport, a Access) error {
	switch a.Kind {
	case "public":
		return nil
	case "local":
		if t != Local {
			return fail("FORBIDDEN", "Only available on this machine")
		}
		return nil
	case "authenticated", "permission":
		token := ""
		if m := bearer.FindStringSubmatch(req.Header.Get("authorization")); m != nil {
			token = m[1]
		}
		if a.Kind == "permission" && a.AllowLocal && token == "" && t == Local {
			return nil
		}
		p, ok := s.Auth.Authenticate(token)
		if token == "" || !ok {
			return fail("UNAUTHORIZED", "Sign in required")
		}
		m, err := s.Auth.PermissionsOf(r.Ctx, p)
		if err != nil {
			return err
		}
		if a.Kind == "permission" && m.Permissions&a.Permissions != a.Permissions {
			return fail("FORBIDDEN", "Missing permission")
		}
		r.Caller = &projects.Caller{WorkspaceID: p.WorkspaceID, UserID: p.UserID, DeviceID: p.DeviceID, Permissions: m.Permissions}
		r.Member = m
		return nil
	}
	return fail("FORBIDDEN", "Procedure has no access rule")
}

type errorBody struct {
	Defined bool   `json:"defined"`
	Code    string `json:"code"`
	Status  int    `json:"status"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

// codeOf is the oRPC error code of err.
func codeOf(err error) string {
	var body errorBody
	describe(err, &body)
	return body.Code
}

func describe(err error, body *errorBody) bool {
	var ae *Error
	var pe *projects.Error
	var au *auth.Error
	var te *team.Error
	switch {
	case errors.As(err, &ae):
		body.Code, body.Message, body.Data = ae.Code, ae.Message, ae.Data
	case errors.As(err, &pe):
		body.Code, body.Message = pe.Code, pe.Message
		if pe.Data != nil {
			body.Data = pe.Data
		}
	case errors.As(err, &te):
		body.Code, body.Message = te.Code, te.Message
		if te.Data != nil {
			body.Data = te.Data
		}
	case errors.As(err, &au):
		body.Code, body.Message = au.Code, au.Message
	default:
		return false
	}
	return true
}

func writeError(w http.ResponseWriter, err error) {
	body := errorBody{Code: "INTERNAL_SERVER_ERROR", Message: "Internal server error"}
	switch {
	case describe(err, &body):
	default:
		// Unexpected failures keep their message (the engine runs on the user's own computer;
		// remote callers are members), as the deployment errors do.
		body.Message = err.Error()
	}
	body.Status = statuses[body.Code]
	if body.Status == 0 {
		body.Status = 500
	}
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(body.Status)
	_ = json.NewEncoder(w).Encode(body)
}

// --- procedures ---------------------------------------------------------------------------

func perm(bits uint64) Access { return Access{Kind: "permission", Permissions: bits} }

func str(r *Request, key string) string {
	var s string
	_ = json.Unmarshal(r.Input[key], &s)
	return s
}

func (s *Server) routes() []route {
	return []route{
		{"GET", "/system/hello", Access{Kind: "public"}, s.hello},
		{"POST", "/system/shutdown", Access{Kind: "local"}, func(r *Request) (any, error) {
			// After the answer is on its way.
			time.AfterFunc(200*time.Millisecond, s.Shutdown)
			return map[string]bool{"stopping": true}, nil
		}},
		{"GET", "/auth/setup", Access{Kind: "local"}, func(r *Request) (any, error) {
			claimed, code := s.Auth.SetupStatus()
			return map[string]any{"ownerClaimed": claimed, "setupCode": code}, nil
		}},
		{"POST", "/auth/setup/redeem", Access{Kind: "public", Guessable: true}, s.redeemSetup},
		{"POST", "/auth/refresh", Access{Kind: "public"}, func(r *Request) (any, error) {
			token := str(r, "refreshToken")
			if token == "" {
				return nil, invalid("refreshToken is required")
			}
			return s.Auth.Refresh(r.Ctx, token)
		}},
		{"GET", "/auth/me", Access{Kind: "authenticated"}, func(r *Request) (any, error) {
			return contract.WhoAmI{WorkspaceID: r.Caller.WorkspaceID, UserID: r.Caller.UserID, DeviceID: r.Caller.DeviceID,
				DisplayName: r.Member.DisplayName, WorkspaceName: r.Member.WorkspaceName, IsOwner: r.Member.IsOwner,
				Permissions: fmt.Sprint(r.Member.Permissions)}, nil
		}},
		{"GET", "/projects", perm(contract.ProjectView), func(r *Request) (any, error) {
			return s.Projects.List(r.Ctx, *r.Caller)
		}},
		{"GET", "/projects/{id}", perm(contract.ProjectView), func(r *Request) (any, error) {
			return s.Projects.Get(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"POST", "/projects/detect", perm(contract.ProjectCreate), func(r *Request) (any, error) {
			path := contract.Trim(str(r, "path"))
			if path == "" || len(path) > 1000 {
				return nil, invalid("path is required")
			}
			return s.Projects.Detect(path)
		}},
		{"POST", "/projects", perm(contract.ProjectCreate), s.createProject},
		{"POST", "/services/{id}/deploy", perm(contract.ServiceDeploy), func(r *Request) (any, error) {
			return s.Projects.Deploy(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"POST", "/services/{id}/stop", perm(contract.ServiceControl), func(r *Request) (any, error) {
			return s.Projects.Stop(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"GET", "/services/{id}/deployments", perm(contract.ProjectView), func(r *Request) (any, error) {
			limit := intInput(r, "limit", 20)
			if limit < 1 || limit > 100 {
				return nil, invalid("limit must be 1–100")
			}
			return s.Projects.Deployments(r.Ctx, *r.Caller, str(r, "id"), limit)
		}},
		{"GET", "/services/{id}/logs", perm(contract.LogsView), s.serviceLogs},
	}
}

func intInput(r *Request, key string, def int) int {
	raw, ok := r.Input[key]
	if !ok {
		return def
	}
	var n int
	if json.Unmarshal(raw, &n) == nil {
		return n
	}
	var s string
	if json.Unmarshal(raw, &s) == nil {
		if _, err := fmt.Sscan(s, &n); err == nil {
			return n
		}
	}
	return -1
}

func (s *Server) hello(r *Request) (any, error) {
	return map[string]any{
		"product":       "selfhost-helper",
		"daemonVersion": s.Version,
		"apiVersion":    APIVersion,
		"minApiMajor":   APIVersion.Major,
		"platform":      map[string]string{"os": nodePlatform(), "arch": nodeArch()},
		"capabilities":  []string{},
	}, nil
}

// nodePlatform and nodeArch name the OS as Node's process.platform/arch do.
func nodePlatform() string {
	if runtime.GOOS == "windows" {
		return "win32"
	}
	return runtime.GOOS
}

func nodeArch() string {
	switch runtime.GOARCH {
	case "amd64":
		return "x64"
	case "386":
		return "ia32"
	}
	return runtime.GOARCH
}

var setupCode = regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`)

func (s *Server) redeemSetup(r *Request) (any, error) {
	var in struct {
		Code        string `json:"code"`
		DisplayName string `json:"displayName"`
		Device      struct {
			Name     string `json:"name"`
			Platform string `json:"platform"`
		} `json:"device"`
	}
	if err := r.Bind(&in); err != nil {
		return nil, err
	}
	code := strings.ToUpper(strings.TrimSpace(in.Code))
	name := strings.TrimSpace(in.DisplayName)
	device, platform := strings.TrimSpace(in.Device.Name), strings.TrimSpace(in.Device.Platform)
	switch {
	case !setupCode.MatchString(code):
		return nil, invalid("Invalid setup code")
	case name == "" || len([]rune(name)) > 100, device == "" || len([]rune(device)) > 100, platform == "" || len([]rune(platform)) > 40:
		return nil, invalid("displayName and device are required")
	}
	return s.Auth.RedeemSetup(r.Ctx, code, name, device, platform)
}

func (s *Server) createProject(r *Request) (any, error) {
	var in projects.CreateInput
	if err := r.Bind(&in); err != nil {
		return nil, err
	}
	in.Name = contract.Trim(in.Name)
	in.Path = contract.Trim(in.Path)
	if in.Name == "" || len([]rune(in.Name)) > 80 || in.Path == "" || len(in.Path) > 1000 || in.Plan == nil {
		return nil, invalid("name, path and plan are required")
	}
	if err := in.Plan.Validate(); err != nil {
		return nil, invalid(err.Error())
	}
	if in.Env != nil {
		if err := checkEnv(in.Env); err != nil {
			return nil, err
		}
	}
	return s.Projects.Create(r.Ctx, *r.Caller, in)
}

func (s *Server) serviceLogs(r *Request) (any, error) {
	limit := intInput(r, "limit", 500)
	cursor := str(r, "cursor")
	if limit < 1 || limit > 2000 || len(cursor) > 100 {
		return nil, invalid("limit must be 1–2000")
	}
	return s.Projects.Logs(r.Ctx, *r.Caller, str(r, "id"), cursor, limit)
}
