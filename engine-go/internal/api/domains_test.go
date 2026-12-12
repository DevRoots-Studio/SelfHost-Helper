package api

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/domains"
)

func TestDomains(t *testing.T) {
	s := newServer(t)
	caddy := &domains.Caddy{DataDir: t.TempDir(), Executable: func(context.Context) (string, error) { return "", errors.New("offline") }}
	t.Cleanup(caddy.Shutdown)
	s.Domains = &domains.Service{DB: s.Projects.DB, Caddy: caddy, DataDir: caddy.DataDir}
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)
	newApp := func(name string) string {
		site := t.TempDir()
		_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>hi</h1>"), 0o644)
		plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
		created := do(t, h, "POST", "/projects", `{"name":"`+name+`","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false}`, token)
		return created.body["services"].([]any)[0].(map[string]any)["id"].(string)
	}
	one, two := newApp("One"), newApp("Two")

	if st := do(t, h, "GET", "/domains/settings", "", token).body; st["caddy"].(map[string]any)["state"] != "off" ||
		st["settings"].(map[string]any)["httpPort"] != float64(80) || st["caddy"].(map[string]any)["version"] != domains.Version {
		t.Fatal(st)
	}
	if c := do(t, h, "POST", "/services/"+one+"/domains", `{"hostname":"not a domain"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	added := do(t, h, "POST", "/services/"+one+"/domains", `{"hostname":"https://App.Example.com/"}`, token)
	if added.status != 200 || added.body["hostname"] != "app.example.com" || added.body["state"] != "error" ||
		added.body["message"] != "Couldn't get Caddy: offline" {
		t.Fatal(added)
	}
	if c := do(t, h, "POST", "/services/"+one+"/domains", `{"hostname":"app.example.com"}`, token); c.status != 409 || c.body["message"] != "This app already has that domain." {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/services/"+two+"/domains", `{"hostname":"app.example.com"}`, token); c.status != 409 || c.body["message"] != "Another app already uses that domain." {
		t.Fatal(c)
	}
	if list := do(t, h, "GET", "/services/"+one+"/domains", "", token); len(list.list) != 1 {
		t.Fatal(list)
	}
	if list := do(t, h, "GET", "/services/"+two+"/domains", "", token); len(list.list) != 0 {
		t.Fatal(list)
	}
	id := added.body["id"].(string)
	if c := do(t, h, "DELETE", "/services/"+two+"/domains/"+id, "", token); c.status != 404 {
		t.Fatal(c)
	}
	for _, bad := range []string{`{"httpPort":0,"httpsPort":443,"email":null}`, `{"httpPort":80,"httpsPort":443}`, `{"httpPort":80,"httpsPort":443,"email":"nope"}`} {
		if c := do(t, h, "PUT", "/domains/settings", bad, token); c.status != 400 {
			t.Fatal(bad, c)
		}
	}
	set := do(t, h, "PUT", "/domains/settings", `{"httpPort":8080,"httpsPort":8443,"email":"me@example.com"}`, token).body
	if set["settings"].(map[string]any)["httpsPort"] != float64(8443) || set["settings"].(map[string]any)["email"] != "me@example.com" {
		t.Fatal(set)
	}
	if c := do(t, h, "DELETE", "/services/"+one+"/domains/"+id, "", token); c.status != 200 || c.body["id"] != id {
		t.Fatal(c)
	}
	// No domains left: Caddy is off.
	if st := do(t, h, "GET", "/domains/settings", "", token).body; st["caddy"].(map[string]any)["state"] != "off" {
		t.Fatal(st)
	}
}
