package api

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/automation"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/jobs"
)

func TestAutomationRoutesAndWebhooks(t *testing.T) {
	s := newServer(t)
	s.Automation = &automation.Service{DB: s.Projects.DB, Runner: s.Projects.Runner, Secrets: s.Projects.Secrets,
		Remote: &automation.Remote{Git: gitcli.System(os.Environ)}, Jobs: &jobs.Queue{DB: s.Projects.DB}}
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)
	site := t.TempDir()
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("hi"), 0o644)
	plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
	created := do(t, h, "POST", "/projects", `{"name":"Site","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false}`, token)
	id := created.body["services"].([]any)[0].(map[string]any)["id"].(string)

	got := do(t, h, "GET", "/services/"+id+"/automation", "", token)
	git := got.body["git"].(map[string]any)
	if got.status != 200 || git["mode"] != "off" || git["intervalMinutes"] != float64(5) || got.body["schedule"].(map[string]any)["timeZone"] == "" {
		t.Fatal(got)
	}
	for _, body := range []string{`{"mode":"sometimes"}`, `{"mode":"deploy","branch":"-x"}`, `{"mode":"deploy","branch":"a..b"}`,
		`{"mode":"deploy","intervalMinutes":0}`} {
		if c := do(t, h, "PUT", "/services/"+id+"/automation/git", body, token); c.status != 400 {
			t.Fatal(body, c)
		}
	}
	// Not a Git folder: saved, and the reason shows.
	on := do(t, h, "PUT", "/services/"+id+"/automation/git", `{"mode":"notify","branch":"main"}`, token)
	if on.status != 200 || on.body["git"].(map[string]any)["branch"] != "main" {
		t.Fatal(on)
	}
	if c := do(t, h, "PUT", "/services/"+id+"/automation/schedule", `{"schedule":{"kind":"daily","time":"3:30"}}`, token); c.status != 400 {
		t.Fatal(c)
	}
	if c := do(t, h, "PUT", "/services/"+id+"/automation/schedule", `{"schedule":{"kind":"cron","expression":"0 0 30 2 *"}}`, token); c.status != 400 ||
		!strings.Contains(c.body["message"].(string), "never runs") {
		t.Fatal(c)
	}
	hook := do(t, h, "PUT", "/services/"+id+"/automation/webhook", `{"action":"create"}`, token)
	path := hook.body["automation"].(map[string]any)["git"].(map[string]any)["webhook"].(map[string]any)["path"].(string)
	if hook.status != 200 || len(hook.body["secret"].(string)) != 64 || !strings.HasPrefix(path, "/hooks/") {
		t.Fatal(hook)
	}

	deliver := func(path string) int {
		req := httptest.NewRequest("POST", path, strings.NewReader(`{}`))
		req.Header.Set("X-Hub-Signature-256", "sha256=bad")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	if code := deliver("/hooks/nope"); code != 404 {
		t.Fatal(code)
	}
	// Wrong signatures are refused, then the address waits.
	for i := 0; i < 10; i++ {
		if code := deliver(path); code != 401 {
			t.Fatal(i, code)
		}
	}
	if code := deliver(path); code != 429 {
		t.Fatal(code)
	}
}
