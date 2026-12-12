package api

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tools"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/workbench"
)

func TestGitWorkbench(t *testing.T) {
	if tools.Find("git") == "" {
		t.Skip("no git")
	}
	home := t.TempDir()
	// No identity from the user's own configuration: the test sets one through the API.
	env := func() []string {
		var out []string
		for _, kv := range os.Environ() {
			if !strings.HasPrefix(kv, "HOME=") && !strings.HasPrefix(kv, "XDG_CONFIG_HOME=") && !strings.HasPrefix(kv, "GIT_") &&
				!strings.HasPrefix(kv, "USERPROFILE=") && !strings.HasPrefix(kv, "EMAIL=") {
				out = append(out, kv)
			}
		}
		return append(out, "HOME="+home, "USERPROFILE="+home, "XDG_CONFIG_HOME="+home, "GIT_CONFIG_NOSYSTEM=1")
	}
	s := newServer(t)
	bench := &workbench.Service{DB: s.Projects.DB}
	s.Git = &workbench.Git{Service: bench, Git: gitcli.System(env)}
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)

	site := t.TempDir()
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>one</h1>\n"), 0o644)
	plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
	created := do(t, h, "POST", "/projects", `{"name":"Site","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false}`, token)
	id := created.body["services"].([]any)[0].(map[string]any)["id"].(string)
	base := "/services/" + id + "/git"
	ok := func(method, path, body string) map[string]any {
		t.Helper()
		c := do(t, h, method, base+path, body, token)
		if c.status != 200 {
			t.Fatalf("%s %s %s: %d %v", method, path, body, c.status, c.body)
		}
		return c.body
	}
	expect := func(status int, method, path, body string) map[string]any {
		t.Helper()
		c := do(t, h, method, base+path, body, token)
		if c.status != status {
			t.Fatalf("%s %s %s: want %d, got %d %v", method, path, body, status, c.status, c.body)
		}
		return c.body
	}
	files := func(st map[string]any) string {
		var out []string
		for _, f := range st["files"].([]any) {
			f := f.(map[string]any)
			out = append(out, fmt.Sprintf("%s:%v/%v", f["path"], f["staged"], f["unstaged"]))
		}
		return strings.Join(out, ",")
	}

	if st := ok("GET", "", ""); st["available"] != true || st["repo"] != false {
		t.Fatal(st)
	}
	expect(412, "GET", "/log", "")
	st := ok("POST", "/init", "")
	if st["repo"] != true || st["branch"] != "main" || st["head"] != nil || files(st) != "index.html:<nil>/untracked" {
		t.Fatal(st)
	}
	expect(409, "POST", "/init", "")
	if log := ok("GET", "/log", ""); len(log["commits"].([]any)) != 0 || log["more"] != false {
		t.Fatal(log)
	}
	if d := ok("GET", "/diff?path=index.html", ""); d["diff"] != "--- /dev/null\n+++ b/index.html\n@@ -0,0 +1,1 @@\n+<h1>one</h1>" {
		t.Fatal(d)
	}
	if st = ok("POST", "/stage", `{}`); files(st) != "index.html:added/<nil>" {
		t.Fatal(files(st))
	}
	if st = ok("POST", "/unstage", `{"paths":["index.html"]}`); files(st) != "index.html:<nil>/untracked" {
		t.Fatal(files(st))
	}
	ok("POST", "/stage", `{"paths":["index.html"]}`)
	expect(412, "POST", "/commit", `{"message":"first"}`)
	expect(400, "PUT", "/identity", `{"name":"Tester","email":"nope"}`)
	if st = ok("PUT", "/identity", `{"name":" Tester ","email":"t@example.com"}`); st["identity"].(map[string]any)["name"] != "Tester" {
		t.Fatal(st)
	}
	commit := ok("POST", "/commit", `{"message":"  first\n\n# a comment\n"}`)
	first := commit["commit"].(map[string]any)
	if first["subject"] != "first" || first["author"] != "Tester" || len(commit["status"].(map[string]any)["files"].([]any)) != 0 {
		t.Fatal(commit)
	}
	expect(400, "POST", "/commit", `{"message":"again"}`)
	expect(400, "POST", "/commit", `{"message":"   "}`)

	// A change, its diff, and throwing it away; a new file deleted by discard.
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>two</h1>\n"), 0o644)
	_ = os.WriteFile(filepath.Join(site, "new.txt"), []byte("new\n"), 0o644)
	if d := ok("GET", "/diff?path=index.html&staged=false", ""); !strings.Contains(d["diff"].(string), "-<h1>one</h1>\n+<h1>two</h1>") {
		t.Fatal(d)
	}
	if d := ok("GET", "/diff?path=index.html&staged=true", ""); d["diff"] != "" {
		t.Fatal(d)
	}
	expect(400, "GET", "/diff?path=../x", "")
	expect(400, "GET", "/diff?path=index.html&staged=maybe", "")
	if st = ok("POST", "/discard", `{"paths":["index.html","new.txt"]}`); files(st) != "" {
		t.Fatal(files(st))
	}
	if _, err := os.Stat(filepath.Join(site, "new.txt")); !os.IsNotExist(err) {
		t.Fatal("new.txt is still there")
	}
	expect(400, "POST", "/discard", `{"paths":[]}`)

	// Branches.
	if st = ok("POST", "/checkout", `{"branch":"feature","create":true}`); st["branch"] != "feature" {
		t.Fatal(st)
	}
	expect(400, "POST", "/checkout", `{"branch":"bad..name"}`)
	expect(400, "POST", "/checkout", `{"branch":"-x"}`)
	_ = os.WriteFile(filepath.Join(site, "feature.txt"), []byte("f\n"), 0o644)
	ok("POST", "/stage", `{}`)
	ok("POST", "/commit", `{"message":"feature work"}`)
	ok("POST", "/checkout", `{"branch":"main"}`)
	expect(400, "DELETE", "/branches", `{"branch":"feature"}`) // not merged
	br := ok("DELETE", "/branches", `{"branch":"feature","force":true}`)
	if br["current"] != "main" || len(br["local"].([]any)) != 1 {
		t.Fatal(br)
	}

	// Stashes: saved, looked at, applied with a conflict, popped and dropped.
	expect(400, "POST", "/stashes", `{}`)
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>stashed</h1>\n"), 0o644)
	_ = os.WriteFile(filepath.Join(site, "extra.txt"), []byte("extra\n"), 0o644)
	if st = ok("POST", "/stashes", `{"message":"wip","includeUntracked":true}`); files(st) != "" {
		t.Fatal(files(st))
	}
	stashes := ok("GET", "/stashes", "")["stashes"].([]any)
	stash := stashes[0].(map[string]any)
	if len(stashes) != 1 || stash["message"] != "wip" || stash["branch"] != "main" || stash["index"] != float64(0) {
		t.Fatal(stashes)
	}
	hash := stash["hash"].(string)
	if d := ok("GET", "/stashes/diff?hash="+hash, ""); !strings.Contains(d["diff"].(string), "+<h1>stashed</h1>") || d["path"] != "stash@{0}" {
		t.Fatal(d)
	}
	expect(400, "GET", "/stashes/diff?hash=xyz", "")
	expect(409, "POST", "/stashes/apply", `{"hash":"`+strings.Repeat("a", 40)+`"}`)
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>conflict</h1>\n"), 0o644)
	ok("POST", "/stage", `{}`)
	ok("POST", "/commit", `{"message":"conflicting"}`)
	applied := ok("POST", "/stashes/apply", `{"hash":"`+hash+`"}`)
	if applied["conflicted"] != true {
		t.Fatal(applied)
	}
	if !strings.Contains(fmt.Sprint(applied["status"]), "conflicted:true") {
		t.Fatal(applied["status"])
	}
	// Back to clean, then pop it for real, and drop what's left.
	ok("POST", "/stage", `{}`)
	ok("POST", "/commit", `{"message":"resolved"}`)
	if left := ok("DELETE", "/stashes", `{"hash":"`+hash+`"}`)["stashes"].([]any); len(left) != 0 {
		t.Fatal(left)
	}
	_ = os.WriteFile(filepath.Join(site, "pop.txt"), []byte("pop\n"), 0o644)
	ok("POST", "/stage", `{}`)
	ok("POST", "/stashes", `{}`)
	popHash := ok("GET", "/stashes", "")["stashes"].([]any)[0].(map[string]any)
	if !strings.HasPrefix(popHash["message"].(string), "WIP on main: ") {
		t.Fatal(popHash)
	}
	if popped := ok("POST", "/stashes/apply", `{"hash":"`+popHash["hash"].(string)+`","pop":true}`); popped["conflicted"] != false {
		t.Fatal(popped)
	}
	if left := ok("GET", "/stashes", "")["stashes"].([]any); len(left) != 0 {
		t.Fatal(left)
	}
	ok("POST", "/commit", `{"message":"pop"}`)

	// Tags.
	expect(400, "POST", "/tags", `{"name":"v1."}`)
	ok("POST", "/tags", `{"name":"v1"}`)
	tags := ok("POST", "/tags", `{"name":"v2","message":"Second\n\nnotes","commit":"`+first["hash"].(string)+`"}`)["tags"].([]any)
	byName := map[string]map[string]any{}
	for _, tg := range tags {
		byName[tg.(map[string]any)["name"].(string)] = tg.(map[string]any)
	}
	if v2 := byName["v2"]; v2["annotated"] != true || v2["hash"] != first["hash"] || v2["subject"] != "first" || v2["message"] != "Second\n\nnotes" || v2["tagger"] != "Tester" {
		t.Fatal(v2)
	}
	if v1 := byName["v1"]; v1["annotated"] != false || v1["message"] != nil || v1["subject"] != "pop" {
		t.Fatal(v1)
	}
	expect(409, "POST", "/tags", `{"name":"v1"}`)
	expect(400, "POST", "/tags", `{"name":"v3","commit":"deadbeef"}`)
	if left := ok("DELETE", "/tags", `{"name":"v1"}`)["tags"].([]any); len(left) != 1 {
		t.Fatal(left)
	}

	// Remotes, push, fetch and pull with a bare repository standing in for the server.
	expect(412, "POST", "/push", `{}`)
	expect(412, "POST", "/tags/push", `{}`)
	expect(400, "POST", "/remotes", `{"name":"origin","url":"/local/path"}`)
	expect(400, "POST", "/remotes", `{"name":"-bad","url":"https://example.com/x.git"}`)
	st = ok("POST", "/remotes", `{"name":"origin","url":"https://user:secret@example.com/x.git"}`)
	if r := st["remotes"].([]any)[0].(map[string]any); r["url"] != "https://example.com/x.git" {
		t.Fatal(r)
	}
	bare := t.TempDir()
	git := func(dir string, args ...string) string {
		t.Helper()
		cmd := exec.Command(tools.Find("git"), args...)
		cmd.Dir, cmd.Env = dir, append(env(), "GIT_AUTHOR_NAME=Other", "GIT_AUTHOR_EMAIL=o@example.com", "GIT_COMMITTER_NAME=Other", "GIT_COMMITTER_EMAIL=o@example.com")
		out, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatal(args, string(out), err)
		}
		return string(out)
	}
	git(bare, "init", "-q", "--bare")
	// Pushing goes to a local folder only in this test: the route allows network URLs alone.
	git(site, "remote", "set-url", "origin", bare)
	expect(412, "POST", "/pull", `{}`)
	if out := ok("POST", "/push", `{}`); out["output"] == nil {
		t.Fatal(out)
	}
	if st = ok("GET", "", ""); st["upstream"] != "origin/main" {
		t.Fatal(st)
	}
	ok("POST", "/tags/push", `{"name":"v2"}`)
	if !strings.Contains(git(bare, "tag"), "v2") {
		t.Fatal("v2 wasn't pushed")
	}
	other := t.TempDir()
	git(other, "clone", "-q", "-b", "main", bare, ".")
	_ = os.WriteFile(filepath.Join(other, "remote.txt"), []byte("r\n"), 0o644)
	git(other, "add", "-A")
	git(other, "commit", "-q", "-m", "from elsewhere")
	git(other, "push", "-q")
	ok("POST", "/fetch", `{}`)
	if st = ok("GET", "", ""); st["behind"] != float64(1) {
		t.Fatal(st)
	}
	ok("POST", "/pull", `{}`)
	if log := ok("GET", "/log?limit=1", ""); log["more"] != true || log["commits"].([]any)[0].(map[string]any)["subject"] != "from elsewhere" {
		t.Fatal(log)
	}
	expect(400, "GET", "/log?limit=0", "")
	page := ok("GET", "/log?limit=2&skip=1", "")
	if c := page["commits"].([]any); len(c) != 2 || c[0].(map[string]any)["subject"] != "pop" {
		t.Fatal(page)
	}
	br = ok("GET", "/branches", "")
	if br["remote"].([]any)[0] != "origin/main" || br["local"].([]any)[0].(map[string]any)["upstream"] != "origin/main" {
		t.Fatal(br)
	}

	// A merge that stops on conflicts, and stopping it.
	_ = os.WriteFile(filepath.Join(other, "index.html"), []byte("<h1>theirs</h1>\n"), 0o644)
	git(other, "commit", "-q", "-am", "theirs")
	git(other, "push", "-q")
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("<h1>ours</h1>\n"), 0o644)
	ok("POST", "/stage", `{}`)
	ok("POST", "/commit", `{"message":"ours"}`)
	if out := ok("POST", "/pull", `{}`); !strings.Contains(out["output"].(string), "CONFLICT") {
		t.Fatal(out)
	}
	if st = ok("GET", "", ""); st["operation"] != "merge" {
		t.Fatal(st)
	}
	if st = ok("POST", "/abort", `{}`); st["operation"] != nil {
		t.Fatal(st)
	}
	expect(400, "POST", "/abort", `{}`)

	// Clone: only network URLs, into an empty folder.
	for body, status := range map[string]int{
		`{"url":"file:///x","path":` + quote(filepath.Join(t.TempDir(), "c")) + `}`:       400,
		`{"url":"--upload-pack=x","path":` + quote(filepath.Join(t.TempDir(), "c")) + `}`: 400,
		`{"url":"https://example.com/x.git","path":"relative"}`:                           400,
		`{"url":"https://example.com/x.git","path":` + quote(site) + `}`:                  409,
	} {
		if c := do(t, h, "POST", "/git/clone", body, token); c.status != status {
			t.Fatal(body, c)
		}
	}
}
