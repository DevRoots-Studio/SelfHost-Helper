package api

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// owner pairs the owner and returns their access token.
func owner(t *testing.T, local http.Handler) string {
	t.Helper()
	code, _ := do(t, local, "GET", "/auth/setup", "", "").body["setupCode"].(string)
	session := do(t, local, "POST", "/auth/setup/redeem",
		`{"code":"`+code+`","displayName":"Me","device":{"name":"pc","platform":"linux"}}`, "")
	token, _ := session.body["accessToken"].(string)
	if token == "" {
		t.Fatal(session)
	}
	return token
}

func TestGroupsProjectsAndSettings(t *testing.T) {
	s := newServer(t)
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)

	site := t.TempDir()
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("hi"), 0o644)
	plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
	created := do(t, h, "POST", "/projects", `{"name":"Site","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false,
		"env":[{"key":"PLAIN","value":"a","secret":false},{"key":"TOKEN","value":"s3","secret":true}]}`, token)
	id, _ := created.body["id"].(string)
	svc := created.body["services"].([]any)[0].(map[string]any)["id"].(string)

	// Groups: created at the end, renamed, then deleted, which ungroups their apps.
	first := do(t, h, "POST", "/categories", `{"name":" Work ","color":"indigo"}`, token)
	second := do(t, h, "POST", "/categories", `{"name":"Home","color":null}`, token)
	if first.body["name"] != "Work" || first.body["sortOrder"] != 0.0 || second.body["sortOrder"] != 1.0 || second.body["color"] != nil {
		t.Fatal(first, second)
	}
	if c := do(t, h, "POST", "/categories", `{"name":"x","color":"Not A Key"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	cat := first.body["id"].(string)
	if c := do(t, h, "PATCH", "/categories/"+cat, `{"name":"Jobs","sortOrder":5}`, token); c.body["name"] != "Jobs" || c.body["color"] != "indigo" || c.body["sortOrder"] != 5.0 {
		t.Fatal(c)
	}

	// Projects: edit what's given, leave the rest; null clears; blank notes clear.
	moved := do(t, h, "PATCH", "/projects/"+id, `{"name":"Blog","categoryId":"`+cat+`","color":"rose","description":"notes  \n"}`, token)
	if moved.body["name"] != "Blog" || moved.body["categoryId"] != cat || moved.body["color"] != "rose" || moved.body["description"] != "notes" || moved.body["slug"] != "site" {
		t.Fatal(moved)
	}
	if c := do(t, h, "PATCH", "/projects/"+id, `{"color":null,"description":"   "}`, token); c.body["color"] != nil || c.body["description"] != nil || c.body["name"] != "Blog" {
		t.Fatal(c)
	}
	if c := do(t, h, "PATCH", "/projects/"+id, `{"categoryId":"missing"}`, token); c.status != 404 {
		t.Fatal(c)
	}
	if c := do(t, h, "DELETE", "/categories/"+cat, "", token); c.body["id"] != cat {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/projects/"+id, "", token); c.body["categoryId"] != nil {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/categories", "", token); len(c.list) != 1 {
		t.Fatal(c)
	}

	// Settings: secrets come back readable to the owner; null keeps a stored secret.
	env := do(t, h, "GET", "/services/"+svc+"/env", "", token)
	if len(env.list) != 2 || env.list[1].(map[string]any)["value"] != "s3" {
		t.Fatal(env)
	}
	kept := do(t, h, "PUT", "/services/"+svc+"/env", `{"vars":[{"key":"TOKEN","value":null,"secret":true},{"key":"NEW","value":"b","secret":false}]}`, token)
	if len(kept.list) != 2 || kept.list[0].(map[string]any)["value"] != "s3" {
		t.Fatal(kept)
	}
	if c := do(t, h, "PUT", "/services/"+svc+"/env", `{"vars":[{"key":"NOPE","value":null,"secret":true}]}`, token); c.status != 400 {
		t.Fatal(c)
	}
	if c := do(t, h, "PUT", "/services/"+svc+"/env", `{"vars":[{"key":"1BAD","value":"x","secret":false}]}`, token); c.status != 400 {
		t.Fatal(c)
	}

	// Deleting a project takes its services and settings with it.
	if c := do(t, h, "DELETE", "/projects/"+id, "", token); c.body["id"] != id {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/projects/"+id, "", token); c.status != 404 {
		t.Fatal(c)
	}
	if c := do(t, h, "GET", "/services/"+svc+"/env", "", token); c.status != 404 {
		t.Fatal(c)
	}
}

func TestEventStream(t *testing.T) {
	s := newServer(t)
	token := owner(t, s.Handler(Local))
	srv := httptest.NewServer(s.Handler(Network))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+"/events", nil)
	req.Header.Set("authorization", "Bearer "+token)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("content-type"), "text/event-stream") {
		t.Fatal(res.Status, res.Header)
	}
	lines := bufio.NewScanner(res.Body)
	if !lines.Scan() || lines.Text() != ": " {
		t.Fatalf("no initial comment: %q", lines.Text())
	}

	// A group made over the API arrives as a "message" whose data is the event's JSON; an
	// event of another workspace doesn't.
	s.Events.Emit("project.changed", "another-workspace", map[string]any{"projectId": "x", "change": "created"})
	c := do(t, s.Handler(Network), "POST", "/categories", `{"name":"Work","color":null}`, token)
	var event, data string
	for lines.Scan() {
		line := lines.Text()
		if strings.HasPrefix(line, "event: ") {
			event = strings.TrimPrefix(line, "event: ")
		}
		if strings.HasPrefix(line, "data: ") {
			data = strings.TrimPrefix(line, "data: ")
			break
		}
	}
	var got map[string]any
	if err := json.Unmarshal([]byte(data), &got); err != nil {
		t.Fatal(err, data)
	}
	if event != "message" || got["type"] != "category.changed" || got["categoryId"] != c.body["id"] || got["change"] != "created" || got["at"] == nil {
		t.Fatal(event, got)
	}
}
