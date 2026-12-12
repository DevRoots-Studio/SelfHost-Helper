package api

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tools"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/workbench"
)

func TestFilesAndSearch(t *testing.T) {
	s := newServer(t)
	rg := ""
	s.Workbench = &workbench.Service{DB: s.Projects.DB, Ripgrep: func() string { return rg }}
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)
	site := t.TempDir()
	write := func(rel, text string) {
		_ = os.MkdirAll(filepath.Dir(filepath.Join(site, rel)), 0o755)
		_ = os.WriteFile(filepath.Join(site, rel), []byte(text), 0o644)
	}
	write("index.html", "<h1>hi</h1>")
	write("file10.txt", "ten")
	write("File2.txt", "two 😀 needle here\nand Needle again\n")
	write("src/app.js", "const needle = 1;\n")
	write("node_modules/x/needle.js", "needle")
	write("long.txt", strings.Repeat("a", 500)+"needle"+strings.Repeat("b", 500))
	write("bin.dat", "ab\x00cd needle")
	_ = os.MkdirAll(filepath.Join(site, ".git"), 0o755)
	write(".git/config", "[core]")
	plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
	created := do(t, h, "POST", "/projects", `{"name":"Site","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false}`, token)
	id := created.body["services"].([]any)[0].(map[string]any)["id"].(string)
	base := "/services/" + id + "/files"

	list := do(t, h, "GET", base, "", token)
	var order []string
	for _, e := range list.body["entries"].([]any) {
		order = append(order, e.(map[string]any)["name"].(string))
	}
	if got := strings.Join(order, ","); got != ".git,node_modules,src,bin.dat,File2.txt,file10.txt,index.html,long.txt" {
		t.Fatal(got)
	}
	// Nothing outside the folder, by ".." or by a link.
	for _, p := range []string{"../x", "src/../../x", "/etc/passwd", "C:/x"} {
		if c := do(t, h, "GET", base+"/content?path="+p, "", token); c.status != 400 {
			t.Fatal(p, c)
		}
	}
	outside := t.TempDir()
	_ = os.WriteFile(filepath.Join(outside, "secret"), []byte("s"), 0o644)
	if err := os.Symlink(outside, filepath.Join(site, "link")); err == nil {
		if c := do(t, h, "GET", base+"/content?path=link/secret", "", token); c.status != 400 || !strings.Contains(c.body["message"].(string), "outside") {
			t.Fatal(c)
		}
		_ = os.Remove(filepath.Join(site, "link"))
	} else if runtime.GOOS != "windows" {
		t.Fatal(err)
	}

	read := do(t, h, "GET", base+"/content?path=File2.txt", "", token)
	if read.body["content"] != "two 😀 needle here\nand Needle again\n" || read.body["binary"] != false {
		t.Fatal(read)
	}
	if bin := do(t, h, "GET", base+"/content?path=bin.dat", "", token); bin.body["binary"] != true || bin.body["content"] != nil {
		t.Fatal(bin)
	}
	at := int64(read.body["modifiedAt"].(float64))
	saved := do(t, h, "PUT", base+"/content", fmt.Sprintf(`{"path":"File2.txt","content":"two 😀 needle here\nand Needle again\n","expectedModifiedAt":%d}`, at), token)
	if saved.status != 200 || saved.body["path"] != "File2.txt" {
		t.Fatal(saved)
	}
	stale := do(t, h, "PUT", base+"/content", `{"path":"File2.txt","content":"x","expectedModifiedAt":1}`, token)
	if stale.status != 409 || stale.body["data"].(map[string]any)["reason"] != "CHANGED_ON_DISK" {
		t.Fatal(stale)
	}
	if c := do(t, h, "PUT", base+"/content", `{"path":".git/config","content":"x"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", base, `{"path":"docs/new/readme.md","kind":"file"}`, token); c.status != 200 || c.body["path"] != "docs/new/readme.md" {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", base, `{"path":"docs/new/readme.md","kind":"file"}`, token); c.status != 409 {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", base+"/rename", `{"from":"docs","to":"guide"}`, token); c.status != 200 || c.body["path"] != "guide" {
		t.Fatal(c)
	}
	if c := do(t, h, "DELETE", base, `{"path":"guide"}`, token); c.status != 200 || c.body["path"] != "guide" {
		t.Fatal(c)
	}
	if c := do(t, h, "DELETE", base, `{"path":""}`, token); c.status != 400 {
		t.Fatal(c)
	}

	search := func(body string) []string {
		t.Helper()
		c := do(t, h, "POST", base+"/search", body, token)
		if c.status != 200 {
			t.Fatal(body, c)
		}
		var out []string
		for _, m := range c.body["matches"].([]any) {
			m := m.(map[string]any)
			out = append(out, fmt.Sprintf("%s:%v:%v+%v %v", m["path"], m["line"], m["column"], m["length"], m["ranges"]))
		}
		return out
	}
	// The same answers from the built-in search and from ripgrep (when this computer has it).
	engines := []string{""}
	if found := tools.Find("rg"); found != "" {
		engines = append(engines, found)
	}
	for _, engine := range engines {
		rg = engine
		// ripgrep searches files in parallel: its order varies, as in the TypeScript engine.
		found := search(`{"query":"needle"}`)
		sort.Strings(found)
		got := strings.Join(found, "\n")
		// Column 7 after the emoji: it's two UTF-16 units. The long line is cut around its match.
		want := "File2.txt:1:7+6 [[7 13]]\nFile2.txt:2:4+6 [[4 10]]\nlong.txt:1:500+6 [[61 67]]\nsrc/app.js:1:6+6 [[6 12]]"
		if got != want {
			t.Fatalf("engine %q:\n%s\nwant\n%s", engine, got, want)
		}
		if got := search(`{"query":"Needle","caseSensitive":true,"include":"*.txt"}`); len(got) != 1 {
			t.Fatal(engine, got)
		}
		if got := search(`{"query":"need","wholeWord":true}`); len(got) != 0 {
			t.Fatal(engine, got)
		}
		if got := search(`{"query":"ne+dle","regex":true,"exclude":"src/**"}`); len(got) != 3 {
			t.Fatal(engine, got)
		}
		if c := do(t, h, "POST", base+"/search", `{"query":"(","regex":true}`, token); c.status != 400 {
			t.Fatal(engine, c)
		}
	}
	if c := do(t, h, "POST", base+"/search", `{"query":"x","include":"../*"}`, token); c.status != 400 {
		t.Fatal(c)
	}
}
