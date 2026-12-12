package domains

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha512"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// The test binary stands in for Caddy.
func TestMain(m *testing.M) {
	switch os.Getenv("DOMAINS_FAKE_CADDY") {
	case "serve":
		fmt.Fprintln(os.Stderr, `{"level":"info","msg":"serving initial configuration"}`)
		fmt.Fprintln(os.Stderr, `{"level":"info","logger":"tls.obtain","msg":"certificate obtained successfully","identifier":"good.example.com"}`)
		fmt.Fprintln(os.Stderr, `{"level":"error","logger":"tls.obtain","msg":"could not get certificate","identifier":"bad.example.com","error":"DNS problem: NXDOMAIN looking up A for bad.example.com"}`)
		time.Sleep(time.Minute)
		os.Exit(0)
	case "denied":
		fmt.Fprintln(os.Stderr, `{"level":"error","msg":"loading config","error":"listen tcp :80: bind: permission denied"}`)
		os.Exit(1)
	}
	os.Exit(m.Run())
}

func TestNormalizeHostname(t *testing.T) {
	for in, want := range map[string]string{
		" App.Example.COM ": "app.example.com", "https://app.example.com/path": "app.example.com", "app.example.com.": "app.example.com",
		"localhost": "", "-x.example.com": "", "x-.example.com": "", "1.2.3.4": "", "a_b.example.com": "", "site.localhost": "site.localhost",
		strings.Repeat("a", 64) + ".com": "",
	} {
		if got := NormalizeHostname(in); got != want {
			t.Errorf("%q: %q, want %q", in, got, want)
		}
	}
}

func TestConfig(t *testing.T) {
	email := "me@example.com"
	raw, _ := json.Marshal(Config([]Route{{"app.example.com", 3100}}, Settings{8080, 8443, &email}, "/data/caddy/data"))
	for _, want := range []string{`"admin":{"disabled":true}`, `"http_port":8080`, `"listen":[":8443"]`,
		`"match":[{"host":["app.example.com"]}]`, `"upstreams":[{"dial":"127.0.0.1:3100"}]`, `{"email":"me@example.com","module":"acme"}`} {
		if !strings.Contains(string(raw), want) {
			t.Fatalf("%s lacks %s", raw, want)
		}
	}
	if raw, _ := json.Marshal(Config(nil, DefaultSettings, "/d")); strings.Contains(string(raw), "tls") {
		t.Fatal(string(raw))
	}
}

func TestStatusAndExplain(t *testing.T) {
	log := []LogEntry{{Level: "error", Identifier: "a.example.com", Error: "Timeout during connect"},
		{Msg: "certificate obtained successfully", Identifier: "b.example.com"}}
	for host, want := range map[string]string{"a.example.com": "error", "b.example.com": "secure", "c.example.com": "waiting"} {
		if got, _ := Status(host, "running", nil, log); got != want {
			t.Errorf("%s: %s", host, got)
		}
	}
	if got, msg := Status("a.example.com", "starting", nil, log); got != "waiting" || *msg != "Starting Caddy…" {
		t.Fatal(got)
	}
	if !strings.Contains(Explain("listen tcp :443: bind: address already in use"), "Another program already uses port 443") {
		t.Fatal(Explain("x"))
	}
}

func archive(t *testing.T, name string, body []byte, windows bool) []byte {
	var buf bytes.Buffer
	if windows {
		zw := zip.NewWriter(&buf)
		w, _ := zw.Create(name)
		_, _ = w.Write(body)
		_ = zw.Close()
		return buf.Bytes()
	}
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	_ = tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(body))})
	_, _ = tw.Write(body)
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

func TestInstall(t *testing.T) {
	windows := runtime.GOOS == "windows"
	name := "caddy"
	if windows {
		name = "caddy.exe"
	}
	file := archive(t, name, []byte("fake caddy"), windows)
	sum := sha512.Sum512(file)
	hits := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits++
		if !strings.HasPrefix(r.URL.Path, "/v9.9.9/caddy_9.9.9_") {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write(file)
	}))
	defer server.Close()
	dir := t.TempDir()
	triple := target(runtime.GOOS, runtime.GOARCH)
	in := Install{Dir: dir, Mirror: server.URL, Version: "9.9.9", Digests: map[string]string{triple: hex.EncodeToString(sum[:])}}
	exe, err := in.Run(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "fake caddy" || exe != filepath.Join(dir, "9.9.9", name) {
		t.Fatal(exe, string(got))
	}
	if _, err := in.Run(context.Background()); err != nil || hits != 1 {
		t.Fatal("installed twice", err, hits)
	}
	in.Dir, in.Digests = t.TempDir(), map[string]string{triple: strings.Repeat("0", 128)}
	if _, err := in.Run(context.Background()); err == nil || !strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatal(err)
	}
	in.GOOS = "plan9"
	if _, err := in.Run(context.Background()); err == nil || !strings.Contains(err.Error(), "no build") {
		t.Fatal(err)
	}
}

func fake(t *testing.T, mode string) *Caddy {
	t.Helper()
	self, _ := os.Executable()
	t.Setenv("DOMAINS_FAKE_CADDY", mode)
	c := &Caddy{DataDir: t.TempDir(), Executable: func(context.Context) (string, error) { return self, nil }}
	t.Cleanup(c.Shutdown)
	return c
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("timed out waiting for " + what)
}

func TestCaddyProcess(t *testing.T) {
	c := fake(t, "serve")
	if state, _ := c.State(); state != "off" {
		t.Fatal(state)
	}
	c.Apply(context.Background(), Config([]Route{{"good.example.com", 3000}}, DefaultSettings, "/d"))
	eventually(t, "running", func() bool { s, _ := c.State(); return s == "running" })
	eventually(t, "the log", func() bool { return len(c.Log()) >= 3 })
	if s, _ := Status("good.example.com", "running", nil, c.Log()); s != "secure" {
		t.Fatal(s)
	}
	if s, msg := Status("bad.example.com", "running", nil, c.Log()); s != "error" || !strings.Contains(*msg, "doesn't point anywhere") {
		t.Fatal(s, msg)
	}
	if raw, err := os.ReadFile(filepath.Join(c.DataDir, "caddy", "caddy.json")); err != nil || !strings.Contains(string(raw), "good.example.com") {
		t.Fatal(err)
	}
	c.Apply(context.Background(), nil)
	if s, _ := c.State(); s != "off" {
		t.Fatal(s)
	}
}

func TestCaddyThatMayNotUseItsPort(t *testing.T) {
	c := fake(t, "denied")
	c.Apply(context.Background(), Config([]Route{{"a.example.com", 3000}}, DefaultSettings, "/d"))
	eventually(t, "failed", func() bool { s, _ := c.State(); return s == "failed" })
	_, msg := c.State()
	if !strings.Contains(*msg, "doesn't let the engine use port 80") {
		t.Fatal(*msg)
	}
	c.mu.Lock()
	retrying := c.retry != nil
	c.mu.Unlock()
	if retrying {
		t.Fatal("a port it may not use was retried")
	}
}

// The real, pinned Caddy: downloaded, checked, and serving an app at a .localhost name over
// HTTPS with its own CA. Downloads ~40 MB, so only with SELFHOST_CADDY_TEST=1.
func TestRealCaddy(t *testing.T) {
	if os.Getenv("SELFHOST_CADDY_TEST") != "1" {
		t.Skip("set SELFHOST_CADDY_TEST=1")
	}
	app := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "hello from the app") }))
	defer app.Close()
	port := app.Listener.Addr().(*net.TCPAddr).Port
	free := func() int {
		l, _ := net.Listen("tcp", "127.0.0.1:0")
		defer l.Close()
		return l.Addr().(*net.TCPAddr).Port
	}
	dir := t.TempDir()
	c := &Caddy{DataDir: dir, Executable: Install{Dir: filepath.Join(dir, "tools", "caddy"), Log: func(l string) { t.Log(l) }}.Run}
	t.Cleanup(c.Shutdown)
	https := free()
	config := Config([]Route{{"site.localhost", port}}, Settings{HTTPPort: free(), HTTPSPort: https}, filepath.Join(dir, "caddy", "data"))
	// Never put the test CA in this computer's trust store (that prompts, and would stay).
	config["apps"].(obj)["pki"] = obj{"certificate_authorities": obj{"local": obj{"install_trust": false}}}
	c.Apply(context.Background(), config)
	for deadline := time.Now().Add(4 * time.Minute); ; time.Sleep(200 * time.Millisecond) {
		s, e := c.State()
		if s == "running" {
			break
		}
		if s == "failed" || time.Now().After(deadline) {
			t.Fatal(s, e, c.Log())
		}
	}
	client := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{
		TLSClientConfig: &tls.Config{InsecureSkipVerify: true, ServerName: "site.localhost"}, //nolint:gosec // Caddy's own CA
		DialContext: func(ctx context.Context, network, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, network, fmt.Sprintf("127.0.0.1:%d", https))
		}}}
	var body []byte
	for deadline := time.Now().Add(time.Minute); ; time.Sleep(500 * time.Millisecond) {
		res, err := client.Get(fmt.Sprintf("https://site.localhost:%d/", https))
		if err == nil {
			body, _ = io.ReadAll(res.Body)
			res.Body.Close()
			if res.StatusCode == 200 {
				break
			}
		}
		if time.Now().After(deadline) {
			t.Fatal(err, string(body), c.Log())
		}
	}
	if string(body) != "hello from the app" {
		t.Fatal(string(body))
	}
}
