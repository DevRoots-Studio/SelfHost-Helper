package api

import (
	"bytes"
	"compress/gzip"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/backups"
)

func TestBackups(t *testing.T) {
	s := newServer(t)
	clock := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	restarted := make(chan struct{}, 1)
	dataDir := t.TempDir()
	s.Backups = &backups.Service{DB: s.Projects.DB, Secrets: s.Projects.Secrets, Runner: s.Projects.Runner, DataDir: dataDir,
		EngineVersion: "9.9.9", TimeZone: func() string { return "UTC" }, Location: time.UTC,
		Restart: func() { restarted <- struct{}{} },
		Now:     func() time.Time { clock = clock.Add(time.Minute); return clock }}
	t.Cleanup(s.Backups.Stop)
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)
	site := t.TempDir()
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>hi</h1>"), 0o644)
	plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
	created := do(t, h, "POST", "/projects", `{"name":"Site","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false}`, token)
	project := created.body["id"].(string)
	svc := created.body["services"].([]any)[0].(map[string]any)["id"].(string)
	if c := do(t, h, "PUT", "/services/"+svc+"/env", `{"vars":[{"key":"TOKEN","value":"hunter2","secret":true}]}`, token); c.status != 200 {
		t.Fatal(c)
	}

	state := do(t, h, "GET", "/backups", "", token).body
	if state["hasPassphrase"] != false || state["timeZone"] != "UTC" || state["nextRunAt"] != nil || len(state["backups"].([]any)) != 0 {
		t.Fatal(state)
	}
	if c := do(t, h, "POST", "/backups", "", token); c.status != 412 {
		t.Fatal(c)
	}
	if c := do(t, h, "PUT", "/backups/passphrase", `{"passphrase":"short"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	if c := do(t, h, "PUT", "/backups/passphrase", `{"passphrase":"correct horse"}`, token); c.status != 200 || c.body["hasPassphrase"] != true {
		t.Fatal(c)
	}
	for _, bad := range []string{`{"dailyAt":"24:00","keep":3}`, `{"dailyAt":null,"keep":0}`, `{"keep":3}`} {
		if c := do(t, h, "PUT", "/backups/settings", bad, token); c.status != 400 {
			t.Fatal(bad, c)
		}
	}
	daily := do(t, h, "PUT", "/backups/settings", `{"dailyAt":"03:30","keep":2}`, token).body
	if next, _ := daily["nextRunAt"].(float64); time.UnixMilli(int64(next)).UTC().Format(time.RFC3339) != "2026-12-09T03:30:00Z" {
		t.Fatal(daily)
	}
	if off := do(t, h, "PUT", "/backups/settings", `{"dailyAt":null,"keep":2}`, token).body; off["nextRunAt"] != nil || off["settings"].(map[string]any)["keep"] != float64(2) {
		t.Fatal(off)
	}

	// Three backups, two kept.
	var names []string
	for range 3 {
		c := do(t, h, "POST", "/backups", "", token)
		if c.status != 200 || c.body["trigger"] != "manual" {
			t.Fatal(c)
		}
		names = append(names, c.body["name"].(string))
	}
	if !backups.Name.MatchString(names[0]) || names[0] == names[1] {
		t.Fatal(names)
	}
	list := do(t, h, "GET", "/backups", "", token).body["backups"].([]any)
	if len(list) != 2 || list[0].(map[string]any)["name"] != names[2] || list[1].(map[string]any)["name"] != names[1] {
		t.Fatal(list, names)
	}
	file := do(t, h, "GET", "/backups/"+names[2], "", token).body
	raw, _ := base64.StdEncoding.DecodeString(file["content"].(string))
	if _, err := gzip.NewReader(bytes.NewReader(raw)); err != nil || file["name"] != names[2] {
		t.Fatal(err, file["name"])
	}
	if c := do(t, h, "GET", "/backups/"+names[0], "", token); c.status != 404 {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/backups/nope.zip", "", token); c.status != 400 {
		t.Fatal(c)
	}

	// After a change, restore: wrong passphrase and junk refused, then the old state is back.
	if c := do(t, h, "PATCH", "/projects/"+project, `{"name":"Renamed"}`, token); c.status != 200 {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/backups/restore", `{"name":"`+names[2]+`","passphrase":"wrong one"}`, token); c.status != 412 {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/backups/restore", `{"content":"bm90IGEgYmFja3Vw","passphrase":"x"}`, token); c.status != 400 || c.body["message"] != "That isn't a SelfHost Helper backup file." {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/backups/restore", `{"passphrase":"x"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	select {
	case <-restarted:
		t.Fatal("restarted after a refused restore")
	default:
	}
	// An uploaded copy restores the same way as one of the engine's own.
	restored := do(t, h, "POST", "/backups/restore", `{"content":"`+file["content"].(string)+`","passphrase":"correct horse"}`, token)
	if restored.status != 200 || restored.body["restartsEngine"] != true {
		t.Fatal(restored)
	}
	select {
	case <-restarted:
	case <-time.After(5 * time.Second):
		t.Fatal("the engine wasn't restarted")
	}
	if p := do(t, h, "GET", "/projects/"+project, "", token); p.body["name"] != "Site" {
		t.Fatal(p)
	}
	// The secret, resealed on the way in, still opens.
	env := do(t, h, "GET", "/services/"+svc+"/env", "", token)
	if len(env.list) != 1 || env.list[0].(map[string]any)["key"] != "TOKEN" || env.list[0].(map[string]any)["value"] != "hunter2" {
		t.Fatal(env)
	}
	if c := do(t, h, "DELETE", "/backups/"+names[1], "", token); c.status != 200 {
		t.Fatal(c)
	}
	if list := do(t, h, "GET", "/backups", "", token).body["backups"].([]any); len(list) != 1 {
		t.Fatal(list)
	}
}
