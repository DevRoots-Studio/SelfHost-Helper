package native

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestWithPathFoldsSpellings(t *testing.T) {
	sep := string(os.PathListSeparator)
	env := WithPath(map[string]string{"Path": "a" + sep + "b", "X": "1"}, []string{"z"})
	if env["PATH"] != "z"+sep+"a"+sep+"b" || env["Path"] != "" || env["X"] != "1" {
		t.Fatalf("%v", env)
	}
}

func TestResolveRequestPath(t *testing.T) {
	root := filepath.Join(t.TempDir(), "site")
	cases := map[string]bool{
		"/":                    true,
		"/a/b.css?x=1":         true,
		"/../etc/passwd":       false,
		"/%2e%2e/secret":       false,
		"/.env":                false,
		"/.well-known/x":       true,
		"/a%00b":               false,
		"/%E0%A4%A":            false,
		"/x/..%5c..%5cwin.ini": false,
	}
	for path, ok := range cases {
		if got := ResolveRequestPath(root, path) != ""; got != ok {
			t.Errorf("%s: %v", path, got)
		}
	}
}

func TestStaticHandler(t *testing.T) {
	root := t.TempDir()
	_ = os.WriteFile(filepath.Join(root, "index.html"), []byte("<h1>home</h1>"), 0o644)
	_ = os.WriteFile(filepath.Join(root, "app.js"), []byte("1"), 0o644)
	_ = os.WriteFile(filepath.Join(root, ".env"), []byte("SECRET=1"), 0o644)
	h := StaticHandler(root)
	get := func(method, path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
		return rec
	}
	if r := get("GET", "/"); r.Code != 200 || r.Body.String() != "<h1>home</h1>" || r.Header().Get("cache-control") != "no-cache" {
		t.Fatal(r.Code, r.Body.String())
	}
	if r := get("GET", "/app.js"); r.Header().Get("content-type") != "text/javascript; charset=utf-8" {
		t.Fatal(r.Header())
	}
	if r := get("GET", "/some/route"); r.Body.String() != "<h1>home</h1>" {
		t.Fatal("no SPA fallback")
	}
	if r := get("GET", "/.env"); r.Code != 404 {
		t.Fatal(".env served")
	}
	if r := get("GET", "/missing.png"); r.Code != 404 {
		t.Fatal(r.Code)
	}
	if r := get("POST", "/"); r.Code != http.StatusMethodNotAllowed {
		t.Fatal(r.Code)
	}
	if r := get("HEAD", "/"); r.Body.Len() != 0 || r.Header().Get("content-length") != "13" {
		t.Fatal("HEAD")
	}
}

func TestFillPlaceholders(t *testing.T) {
	got, _ := FillPlaceholders([]string{"--bind", "${HOST}:${PORT}"}, "127.0.0.1", "41000")
	if got[1] != "127.0.0.1:41000" {
		t.Fatal(got)
	}
	if _, err := FillPlaceholders([]string{"${PORT}"}, "h", ""); err == nil {
		t.Fatal("no error")
	}
}

func TestRunStepStreamsAndFails(t *testing.T) {
	self, _ := os.Executable()
	var lines []string
	log := func(l, s string) { lines = append(lines, s+":"+l) }
	env := BaseEnv()
	env["NATIVE_TEST_CHILD"] = "1"
	err := RunStep(context.Background(), self, []string{"-test.run=TestChildHelper"}, t.TempDir(), env, log)
	if err == nil || err.(*StepError).ExitCode == nil || *err.(*StepError).ExitCode != 4 {
		t.Fatalf("%v", err)
	}
	joined := strings.Join(lines, "\n")
	if !strings.Contains(joined, "stdout:CI=1") || !strings.Contains(joined, "stderr:oops") || !strings.Contains(joined, "stdout:no newline") {
		t.Fatal(joined)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := RunStep(ctx, self, nil, t.TempDir(), env, log); err == nil || err.Error() != "Cancelled" {
		t.Fatal(err)
	}
	_ = runtime.GOOS
}

// TestChildHelper is the step RunStep runs.
func TestChildHelper(t *testing.T) {
	if os.Getenv("NATIVE_TEST_CHILD") != "1" {
		t.Skip("helper")
	}
	os.Stdout.WriteString("CI=" + os.Getenv("CI") + "\r\n")
	os.Stderr.WriteString("oops\n")
	os.Stdout.WriteString("no newline")
	os.Exit(4)
}
