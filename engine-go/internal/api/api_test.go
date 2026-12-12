package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/auth"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/team"
)

type call struct {
	status int
	body   map[string]any
	list   []any
}

func setup(t *testing.T) (local, network http.Handler) {
	s := newServer(t)
	return s.Handler(Local), s.Handler(Network)
}

func newServer(t *testing.T) *Server {
	dir := t.TempDir()
	database, err := db.Open(filepath.Join(dir, "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	a := auth.New(database, dir, func(string) {})
	if err := a.Init(context.Background()); err != nil {
		t.Fatal(err)
	}
	box, _ := secretbox.New(make([]byte, 32))
	// No supervisor runs: statuses are "unknown", as when it can't be reached.
	link := supervisor.NewLink(supervisor.Launch{PipePath: filepath.Join(dir, "none.sock"), Command: filepath.Join(dir, "missing")}, nil)
	runner := &projects.Runner{DB: database, Driver: &native.Driver{Supervisor: link, Self: []string{"x"}}, Secrets: box, LogsDir: dir}
	bus := events.NewBus()
	runner.Events = bus
	return &Server{Version: "9.9.9", Auth: a, Events: bus, Team: &team.Service{DB: database, Auth: a, Events: bus},
		Projects: &projects.Service{DB: database, Runner: runner, Secrets: box, Ports: projects.DefaultPorts, Events: bus},
		LogsDir:  runner.LogDir, Shutdown: func() {}, Log: func(string) {}}
}

func do(t *testing.T, h http.Handler, method, path, body, token string) call {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	c := call{status: rec.Code}
	raw := rec.Body.Bytes()
	if len(raw) > 0 && raw[0] == '[' {
		_ = json.Unmarshal(raw, &c.list)
	} else {
		_ = json.Unmarshal(raw, &c.body)
	}
	return c
}

func TestProceduresAndAccess(t *testing.T) {
	local, network := setup(t)
	hello := do(t, network, "GET", "/system/hello", "", "")
	if hello.status != 200 || hello.body["product"] != "selfhost-helper" || hello.body["daemonVersion"] != "9.9.9" {
		t.Fatal(hello)
	}
	// Local-only procedures refuse the network.
	if c := do(t, network, "GET", "/auth/setup", "", ""); c.status != 403 || c.body["code"] != "FORBIDDEN" || c.body["defined"] != false {
		t.Fatal(c)
	}
	setup := do(t, local, "GET", "/auth/setup", "", "")
	code, _ := setup.body["setupCode"].(string)
	if setup.body["ownerClaimed"] != false || code == "" {
		t.Fatal(setup)
	}
	if c := do(t, local, "POST", "/auth/setup/redeem", `{"code":"nope","displayName":"x","device":{"name":"a","platform":"b"}}`, ""); c.status != 400 {
		t.Fatal(c)
	}
	session := do(t, local, "POST", "/auth/setup/redeem",
		`{"code":"`+strings.ToLower(code)+`","displayName":" Me ","device":{"name":"pc","platform":"linux"}}`, "")
	token, _ := session.body["accessToken"].(string)
	if session.status != 200 || token == "" {
		t.Fatal(session)
	}
	if c := do(t, network, "GET", "/projects", "", ""); c.status != 401 || c.body["message"] != "Sign in required" {
		t.Fatal(c)
	}
	if c := do(t, network, "GET", "/projects", "", token); c.status != 200 || c.list == nil {
		t.Fatal(c)
	}
	me := do(t, network, "GET", "/auth/me", "", token)
	if me.body["displayName"] != "Me" || me.body["isOwner"] != true {
		t.Fatal(me)
	}
	if c := do(t, network, "GET", "/projects/nope", "", token); c.status != 404 || c.body["code"] != "NOT_FOUND" {
		t.Fatal(c)
	}
	if c := do(t, network, "GET", "/no/such/route", "", ""); c.status != 501 || c.body["code"] != "NOT_IMPLEMENTED" {
		t.Fatal(c)
	}
	if c := do(t, network, "GET", "/events", "", ""); c.status != 401 {
		t.Fatal(c)
	}

	// Detect and create without deploying: the project comes back with its service.
	site := t.TempDir()
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("hi"), 0o644)
	found := do(t, network, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token)
	plan, _ := json.Marshal(found.body["plan"])
	created := do(t, network, "POST", "/projects",
		`{"name":"My Site!","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false,"env":[{"key":"API_TOKEN","value":"s3","secret":true}]}`, token)
	if created.status != 200 || created.body["slug"] != "my-site" {
		t.Fatal(created)
	}
	services := created.body["services"].([]any)
	svc := services[0].(map[string]any)
	if svc["kind"] != "static" || svc["status"] != "unknown" || svc["url"] == nil || svc["latestDeployment"] != nil {
		t.Fatal(svc)
	}
	// A plan with other commands needs SERVICE_EDIT_COMMANDS: the owner has it.
	custom := strings.Replace(string(plan), `"install":[]`, `"install":[{"command":"echo","args":["hi"]}]`, 1)
	if c := do(t, network, "POST", "/projects", `{"name":"My Site","path":`+quote(site)+`,"plan":`+custom+`,"deploy":false}`, token); c.status != 200 || c.body["slug"] != "my-site-2" {
		t.Fatal(c)
	}
	if c := do(t, network, "POST", "/projects", `{"name":"","path":"x","plan":{}}`, token); c.status != 400 {
		t.Fatal(c)
	}
}

func quote(s string) string { raw, _ := json.Marshal(s); return string(raw) }
