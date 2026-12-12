package install

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
)

// The test binary stands in for the engine: `serve` listens on INSTALL_TEST_PIPE and stops when
// asked to, like the real one.
func TestMain(m *testing.M) {
	if pipe := os.Getenv("INSTALL_TEST_PIPE"); pipe != "" && len(os.Args) > 1 && os.Args[1] == "serve" {
		l, err := platform.Listen(pipe)
		if err != nil {
			fmt.Println("listen:", err)
			os.Exit(3)
		}
		fmt.Println("fake engine up")
		mux := http.NewServeMux()
		mux.HandleFunc("POST /system/shutdown", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`{"stopping":true}`))
			time.AfterFunc(100*time.Millisecond, func() { _ = l.Close(); os.Exit(0) })
		})
		_ = http.Serve(l, mux)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func testPipe(t *testing.T) string {
	if runtime.GOOS == "windows" {
		return `\\.\pipe\selfhost-install-test-` + hex.EncodeToString([]byte(t.Name()))[:16] + fmt.Sprint(time.Now().UnixNano())
	}
	// Short: socket paths are limited to about 100 bytes.
	dir, err := os.MkdirTemp("", "shi")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return filepath.Join(dir, "e.sock")
}

func TestLayout(t *testing.T) {
	win := LayoutFor("windows", `C:\Users\ada`, `C:\Users\ada\AppData\Local`, `C:\Users\ada\AppData\Roaming\SelfHost Helper\daemon`)
	if win.Exe != `C:\Users\ada\AppData\Local\Programs\SelfHost Engine\selfhost.exe` ||
		win.LogFile != `C:\Users\ada\AppData\Roaming\SelfHost Helper\daemon\engine.log` {
		t.Fatalf("%+v", win)
	}
	if w := LayoutFor("windows", `C:\U`, "", `C:\D`); w.Exe != `C:\U\AppData\Local\Programs\SelfHost Engine\selfhost.exe` {
		t.Fatal(w.Exe)
	}
	if l := LayoutFor("linux", "/home/ada", "", "/home/ada/.local/share/selfhost-helper/daemon"); l.Exe != "/home/ada/.local/bin/selfhost" ||
		l.LogFile != "/home/ada/.local/share/selfhost-helper/daemon/engine.log" {
		t.Fatalf("%+v", l)
	}
}

func TestLoginStart(t *testing.T) {
	exe := `C:\Users\ada\AppData\Local\Programs\SelfHost Engine\selfhost.exe`
	if got := RunKeyCommand(exe, `C:\WINDOWS`); got != `"C:\WINDOWS\System32\conhost.exe" --headless "`+exe+`" start` {
		t.Fatal(got)
	}
	layout := LayoutFor("linux", "/home/a b", "", "/home/a b/data")
	plist := LaunchdPlist(layout, "/usr/bin:/a&b", "/var/folders/x/T/")
	if !strings.Contains(plist, "<string>/home/a b/.local/bin/selfhost</string>\n    <string>serve</string>") ||
		!strings.Contains(plist, "<string>/usr/bin:/a&amp;b</string>") ||
		!strings.Contains(plist, "<key>TMPDIR</key>\n    <string>/var/folders/x/T/</string>\n  </dict>") {
		t.Fatal(plist)
	}
	if strings.Contains(LaunchdPlist(layout, "/usr/bin", ""), "TMPDIR") {
		t.Fatal("no TMPDIR to pass, none written")
	}
	unit := SystemdUnitFile(layout, "/usr/bin:/100%")
	for _, want := range []string{`ExecStart="/home/a b/.local/bin/selfhost" serve`, `Environment="PATH=/usr/bin:/100%%"`, "Restart=on-failure"} {
		if !strings.Contains(unit, want) {
			t.Fatal(want, unit)
		}
	}

	// Linux: the unit is written and enabled, then removed.
	home := t.TempDir()
	var calls []string
	run := func(command string, args ...string) error {
		calls = append(calls, strings.Join(append([]string{command}, args...), " "))
		return nil
	}
	layout.LogFile = filepath.Join(home, "engine.log")
	where, err := RegisterLogin(LoginFacts{GOOS: "linux", Home: home, Layout: layout, PathEnv: "/usr/bin"}, run)
	if err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(where); !strings.Contains(string(data), "serve") {
		t.Fatal(string(data))
	}
	if info, _ := os.Stat(layout.LogFile); runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatal(info.Mode())
	}
	if !slices.Equal(calls, []string{"systemctl --user daemon-reload", "systemctl --user enable selfhost-engine.service"}) {
		t.Fatal(calls)
	}
	UnregisterLogin("linux", home, run)
	if _, err := os.Stat(where); !os.IsNotExist(err) {
		t.Fatal("the unit stayed")
	}

	// Windows: the Run key.
	var reg []string
	winLayout := LayoutFor("windows", `C:\U`, `C:\L`, `C:\R`)
	_, err = RegisterLogin(LoginFacts{GOOS: "windows", Layout: winLayout, SystemRoot: `C:\W`}, func(c string, a ...string) error {
		reg = append([]string{c}, a...)
		return nil
	})
	want := []string{"reg", "add", RunKey, "/v", "SelfHost Engine", "/t", "REG_SZ", "/d",
		`"C:\W\System32\conhost.exe" --headless "C:\L\Programs\SelfHost Engine\selfhost.exe" start`, "/f"}
	if err != nil || !slices.Equal(reg, want) {
		t.Fatal(err, reg)
	}
}

func TestWindowsExtras(t *testing.T) {
	if s := UserPathScript(true); !strings.Contains(s, "$d = $env:SELFHOST_INSTALL_DIR") || !strings.Contains(s, "+ $d") {
		t.Fatal(s)
	}
	if strings.Contains(UserPathScript(false), "+ $d") {
		t.Fatal("removing must not add")
	}
	entry := UninstallEntry(LayoutFor("windows", `C:\U`, `C:\L`, `C:\R`), "1.1.0")
	if !slices.Contains(entry, [3]string{"UninstallString", "REG_SZ", `"C:\L\Programs\SelfHost Engine\selfhost.exe" uninstall`}) {
		t.Fatal(entry)
	}
}

func TestVersionsAndNames(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{{"1.2.0", "1.1.9", true}, {"1.10.0", "1.9.0", true}, {"1.1.0", "1.1.0", false}, {"1.1.0", "1.1.0-beta", true},
		{"1.1.0-beta", "1.1.0", false}, {"1.1.0-beta.2", "1.1.0-beta.1", true}, {"0.0.0-dev", "1.0.0", false}, {"1.0.0-", "1.0.0", true}} {
		if got := IsNewer(c.a, c.b); got != c.want {
			t.Errorf("IsNewer(%s, %s) = %v", c.a, c.b, got)
		}
	}
	if PlatformKey("windows", "amd64") != "windows-x64" || PlatformKey("darwin", "arm64") != "macos-arm64" || PlatformKey("linux", "amd64") != "linux-x64" {
		t.Fatal("platform keys")
	}
	if EngineFileName("1.1.0", "windows-x64") != "selfhost-1.1.0-windows-x64.exe" || EngineFileName("1.1.0", "linux-x64") != "selfhost-1.1.0-linux-x64" {
		t.Fatal("file names")
	}
}

type release struct {
	key      ed25519.PrivateKey
	pub      string // PEM
	manifest []byte
	sig      string
	exe      []byte
}

func newRelease(t *testing.T, version string, exe []byte) release {
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	der, _ := x509.MarshalPKIXPublicKey(pub)
	sum := sha256.Sum256(exe)
	key := PlatformKey(runtime.GOOS, runtime.GOARCH)
	m, _ := json.Marshal(Manifest{Format: 1, Version: version, Files: map[string]EngineFile{
		key: {Name: EngineFileName(version, key), SHA256: hex.EncodeToString(sum[:]), Size: int64(len(exe))}}})
	return release{key: priv, pub: string(pem.EncodeToMemory(&pem.Block{Type: "PUBLIC KEY", Bytes: der})), manifest: m,
		sig: base64.StdEncoding.EncodeToString(ed25519.Sign(priv, m)), exe: exe}
}

func TestManifestSignature(t *testing.T) {
	r := newRelease(t, "1.2.0", []byte("x"))
	key, err := ParsePublicKey(r.pub)
	if err != nil {
		t.Fatal(err)
	}
	// The forms -ldflags can carry: \n for the line breaks, or the DER's base64.
	block, _ := pem.Decode([]byte(r.pub))
	for _, form := range []string{strings.ReplaceAll(r.pub, "\n", `\n`), base64.StdEncoding.EncodeToString(block.Bytes)} {
		if k, err := ParsePublicKey(form); err != nil || !k.Equal(key) {
			t.Fatal(form, err)
		}
	}
	if m, err := ReadManifest(r.manifest, r.sig, key); err != nil || m.Version != "1.2.0" {
		t.Fatal(m, err)
	}
	changed := bytes.Replace(r.manifest, []byte("1.2.0"), []byte("9.9.9"), 1)
	if _, err := ReadManifest(changed, r.sig, key); err == nil || !strings.Contains(err.Error(), "isn't signed") {
		t.Fatal(err)
	}
	other, _, _ := ed25519.GenerateKey(rand.Reader)
	if _, err := ReadManifest(r.manifest, r.sig, other); err == nil {
		t.Fatal("another key must not do")
	}
	if _, err := ReadManifest(r.manifest, "not base64!", key); err == nil {
		t.Fatal("a broken signature must not do")
	}
}

// serve is a release mirror laid out like GitHub's: latest/download/… and download/v<version>/….
func serve(t *testing.T, r release, exe []byte) string {
	var m Manifest
	_ = json.Unmarshal(r.manifest, &m)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		switch req.URL.Path {
		case "/latest/download/engine.json":
			_, _ = w.Write(r.manifest)
		case "/latest/download/engine.json.sig":
			_, _ = w.Write([]byte(r.sig))
		default:
			for _, f := range m.Files {
				if req.URL.Path == "/download/v"+m.Version+"/"+f.Name {
					_, _ = w.Write(exe)
					return
				}
			}
			http.NotFound(w, req)
		}
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestUpdate(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the fake engines are shell scripts")
	}
	script := func(v string) []byte { return []byte("#!/bin/sh\necho " + v + "\n") }
	r := newRelease(t, "1.2.0", script("1.2.0"))
	key, _ := ParsePublicKey(r.pub)
	dir := t.TempDir()
	layout := Layout{Dir: dir, Exe: filepath.Join(dir, "selfhost"), DataDir: dir, LogFile: filepath.Join(dir, "engine.log")}
	pipe := testPipe(t) // nothing listens: no engine runs
	var out bytes.Buffer

	if _, err := update(layout, "1.1.0", key, false, &out, pipe); err == nil || !strings.Contains(err.Error(), "isn't installed") {
		t.Fatal(err)
	}
	_ = os.WriteFile(layout.Exe, script("1.1.0"), 0o755)

	// A download that doesn't match the list: the old engine stays.
	t.Setenv("SELFHOST_RELEASES_URL", serve(t, r, script("6.6.6"))+"/")
	if _, err := update(layout, "1.1.0", key, false, &out, pipe); err == nil || !strings.Contains(err.Error(), "doesn't match") {
		t.Fatal(err)
	}
	t.Setenv("SELFHOST_RELEASES_URL", serve(t, r, r.exe))
	if newer, err := update(layout, "1.1.0", key, true, &out, pipe); err != nil || !newer || InstalledVersion(layout.Exe) != "1.1.0" {
		t.Fatal("check", newer, err)
	}
	if newer, err := update(layout, "1.1.0", key, false, &out, pipe); err != nil || !newer {
		t.Fatal(newer, err, out.String())
	}
	if v := InstalledVersion(layout.Exe); v != "1.2.0" {
		t.Fatal("installed", v)
	}
	if _, err := os.Stat(layout.Exe + ".old"); !os.IsNotExist(err) {
		t.Fatal("the old engine stayed")
	}
	if newer, err := update(layout, "1.2.0", key, false, &out, pipe); err != nil || newer || !strings.Contains(out.String(), "up to date (1.2.0)") {
		t.Fatal(newer, err, out.String())
	}
	// Signed by someone else: refused.
	other, _, _ := ed25519.GenerateKey(rand.Reader)
	if _, err := update(layout, "1.2.0", other, false, &out, pipe); err == nil || !strings.Contains(err.Error(), "isn't signed") {
		t.Fatal(err)
	}
}

func TestStartAndStop(t *testing.T) {
	pipe := testPipe(t)
	t.Setenv("INSTALL_TEST_PIPE", pipe)
	self, _ := os.Executable()
	log := filepath.Join(t.TempDir(), "logs", "engine.log")
	if stopped, err := Stop(pipe, 0); err != nil || stopped {
		t.Fatal("nothing to stop", stopped, err)
	}
	started, err := Start(self, log, pipe, 30*time.Second)
	if err != nil || !started {
		t.Fatal(started, err)
	}
	t.Cleanup(func() { _, _ = Stop(pipe, 0) })
	if again, err := Start(self, log, pipe, 0); err != nil || again {
		t.Fatal("already running", again, err)
	}
	if data, _ := os.ReadFile(log); !strings.Contains(string(data), "--- starting the engine at") || !strings.Contains(string(data), "fake engine up") {
		t.Fatal(string(data))
	}
	if stopped, err := Stop(pipe, 0); err != nil || !stopped || PipeAnswers(pipe, time.Second) {
		t.Fatal(stopped, err)
	}

	// An engine that fails says why, from its log.
	broken := filepath.Join(t.TempDir(), "broken")
	if runtime.GOOS == "windows" {
		broken += ".cmd"
		_ = os.WriteFile(broken, []byte("@echo the data folder is broken\r\n@exit /b 2\r\n"), 0o755)
	} else {
		_ = os.WriteFile(broken, []byte("#!/bin/sh\necho the data folder is broken\nexit 2\n"), 0o755)
	}
	if _, err := exec.LookPath(broken); err != nil {
		t.Skip(err)
	}
	if _, err := Start(broken, log, pipe, 10*time.Second); err == nil || !strings.Contains(err.Error(), "code 2") || !strings.Contains(err.Error(), "the data folder is broken") {
		t.Fatal(err)
	}
}
