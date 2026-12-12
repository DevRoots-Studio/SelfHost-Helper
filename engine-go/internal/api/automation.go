package api

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/automation"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// validBranch is the contract's rough check of a branch name; Git has the last word.
func validBranch(name string) bool {
	if name == "" || utf16Len(name) > 200 || strings.HasPrefix(name, "-") || strings.Contains(name, "..") ||
		strings.Contains(name, "//") || strings.HasSuffix(name, "/") || strings.HasSuffix(name, ".") {
		return false
	}
	return !strings.ContainsAny(name, " \t\n\r\f\v~^:?*[\\")
}

func (s *Server) automationRoutes() []route {
	a := s.Automation
	deploy := contract.ProjectEdit | contract.ServiceDeploy
	return []route{
		{"GET", "/services/{id}/automation", perm(contract.ProjectView), func(r *Request) (any, error) {
			return a.Get(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"PUT", "/services/{id}/automation/git", perm(deploy), func(r *Request) (any, error) {
			var in struct {
				Mode            string           `json:"mode"`
				Branch          *json.RawMessage `json:"branch"`
				IntervalMinutes *json.RawMessage `json:"intervalMinutes"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			if in.Mode != "off" && in.Mode != "deploy" && in.Mode != "notify" {
				return nil, invalid("mode must be off, deploy or notify")
			}
			var branch *string
			if in.Branch != nil && string(*in.Branch) != "null" {
				var b string
				if json.Unmarshal(*in.Branch, &b) != nil || !validBranch(strings.TrimSpace(b)) {
					return nil, invalid("That isn't a valid branch name")
				}
				b = strings.TrimSpace(b)
				branch = &b
			}
			interval := 5
			if in.IntervalMinutes != nil {
				if json.Unmarshal(*in.IntervalMinutes, &interval) != nil || interval < 1 || interval > 24*60 {
					return nil, invalid("intervalMinutes must be 1–1440")
				}
			}
			return a.SetGit(r.Ctx, *r.Caller, str(r, "id"), in.Mode, branch, interval)
		}},
		{"PUT", "/services/{id}/automation/schedule", perm(contract.SchedulesManage | contract.ServiceDeploy), func(r *Request) (any, error) {
			raw, ok := r.Input["schedule"]
			if !ok {
				return nil, invalid("schedule is required (null clears it)")
			}
			var schedule *automation.Schedule
			if string(raw) != "null" {
				schedule = &automation.Schedule{}
				if err := json.Unmarshal(raw, schedule); err != nil {
					return nil, invalid("schedule must be daily, weekly or cron")
				}
				if err := schedule.Check(); err != nil {
					return nil, invalid(err.Error())
				}
			}
			return a.SetSchedule(r.Ctx, *r.Caller, str(r, "id"), schedule)
		}},
		{"PUT", "/services/{id}/automation/webhook", perm(deploy), func(r *Request) (any, error) {
			action := str(r, "action")
			if action != "create" && action != "rotate" && action != "remove" {
				return nil, invalid("action must be create, rotate or remove")
			}
			out, secret, err := a.SetWebhook(r.Ctx, *r.Caller, str(r, "id"), action)
			return map[string]any{"automation": out, "secret": secret}, err
		}},
		{"POST", "/services/{id}/automation/check", perm(contract.ServiceDeploy), func(r *Request) (any, error) {
			return a.Check(r.Ctx, *r.Caller, str(r, "id"))
		}},
		{"POST", "/services/{id}/automation/deploy", perm(contract.ServiceDeploy), func(r *Request) (any, error) {
			return a.DeployPending(r.Ctx, *r.Caller, str(r, "id"))
		}},
	}
}

var (
	hookLimiterOnce sync.Once
	hookLimiter     *attemptLimiter
)

// webhook is POST /hooks/{id} (ADR-0034): outside the API, unauthenticated except for the
// delivery's signature, checked over the exact bytes received.
func (s *Server) webhook(w http.ResponseWriter, req *http.Request) {
	reply := func(status int, message string) {
		w.Header().Set("content-type", "application/json")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(map[string]string{"message": message})
	}
	// Wrong signatures from one address: 10 per 10 minutes, like setup codes.
	hookLimiterOnce.Do(func() { hookLimiter = newAttemptLimiter(10, 10*time.Minute) })
	address := req.RemoteAddr
	if host, _, err := net.SplitHostPort(address); err == nil {
		address = host
	}
	if wait := hookLimiter.retryAfter(address); wait > 0 {
		w.Header().Set("retry-after", strconv.Itoa(wait))
		reply(429, "Too many wrong signatures from this address. Try again later.")
		return
	}
	body, err := io.ReadAll(io.LimitReader(req.Body, 16<<20))
	if err != nil {
		reply(400, "Unreadable body.")
		return
	}
	headers := map[string]string{}
	for name, values := range req.Header {
		if len(values) > 0 {
			headers[strings.ToLower(name)] = values[0]
		}
	}
	id := req.PathValue("id")
	if len(id) > 64 {
		id = id[:64]
	}
	verdict, found, err := s.Automation.Deliver(req.Context(), id, headers, body)
	switch {
	case err != nil:
		s.Log("Webhook: " + err.Error())
		reply(500, "Internal server error")
	case !found:
		reply(404, "No webhook at this address.")
	case verdict.Kind == "unauthorized":
		hookLimiter.fail(address)
		reply(401, "The signature doesn't match this webhook's secret.")
	case verdict.Kind == "ping":
		reply(200, "Webhook works.")
	case verdict.Kind == "ignored":
		reply(200, `Nothing to do for "`+verdict.Event+`" events; pushes deploy.`)
	default:
		reply(202, "Looking for new commits.")
	}
}
