package runtimes

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

func archiveOf(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	if runtime.GOOS == "windows" {
		z := zip.NewWriter(&buf)
		for name, body := range files {
			w, _ := z.Create(name)
			_, _ = w.Write([]byte(body))
		}
		_ = z.Close()
		return buf.Bytes()
	}
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		_ = tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(body)), Typeflag: tar.TypeReg})
		_, _ = tw.Write([]byte(body))
	}
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

func TestGoReleases(t *testing.T) {
	file := func(v, goos string) GoReleaseFile {
		return GoReleaseFile{Filename: v + "." + goos, OS: goos, Arch: "amd64", Kind: "archive"}
	}
	releases := []GoRelease{
		{Version: "go1.28rc1", Stable: false, Files: []GoReleaseFile{file("go1.28rc1", "linux")}},
		{Version: "go1.26.9", Stable: true, Files: []GoReleaseFile{file("go1.26.9", "linux")}},
		{Version: "go1.27.4", Stable: true, Files: []GoReleaseFile{file("go1.27.4", "windows")}},
	}
	if v, f, _ := PickGoRelease(releases, "1.22", "linux", "amd64"); v != "1.26.9" || f.Filename != "go1.26.9.linux" {
		t.Fatal(v, f)
	}
	if v, _, _ := PickGoRelease(releases, "1.22", "windows", "amd64"); v != "1.27.4" {
		t.Fatal(v)
	}
	if _, f, err := PickGoRelease(releases, "1.27.5", "linux", "amd64"); f != nil || err != nil {
		t.Fatal(f, err)
	}
	if _, _, err := PickGoRelease(releases, "1", "freebsd", "amd64"); err == nil {
		t.Fatal("freebsd isn't supported")
	}
	if CompareGo("1.22", "1.22.0") != 0 || CompareGo("go1.22rc1", "1.22") != 0 || CompareGo("1.9", "1.10") >= 0 {
		t.Fatal("version order")
	}
}

// A fake go.dev: the newest Go meeting go.mod is downloaded, verified and used; a corrupt archive
// isn't installed; offline, an installed Go is used.
func TestManagedGo(t *testing.T) {
	version := "1.27.4"
	goos, goarch := runtime.GOOS, runtime.GOARCH
	ext := "tar.gz"
	if goos == "windows" {
		ext = "zip"
	}
	filename := "go" + version + "." + goos + "-" + goarch + "." + ext
	body := archiveOf(t, map[string]string{"go/bin/" + exeName("go"): "#!/bin/sh\n", "go/bin/" + exeName("gofmt"): ""})
	sum := sha256.Sum256(body)
	digest := hex.EncodeToString(sum[:])
	var corrupt, offline atomic.Bool
	var downloads atomic.Int32
	mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if offline.Load() {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		switch r.URL.Path {
		case "/":
			_ = json.NewEncoder(w).Encode([]GoRelease{{Version: "go" + version, Stable: true,
				Files: []GoReleaseFile{{Filename: filename, OS: goos, Arch: goarch, Kind: "archive", SHA256: digest, Version: "go" + version}}}})
		case "/" + filename:
			downloads.Add(1)
			if corrupt.Load() {
				_, _ = w.Write(append([]byte{}, body[:len(body)-1]...))
				return
			}
			_, _ = w.Write(body)
		default:
			http.NotFound(w, r)
		}
	}))
	defer mirror.Close()
	noSystem := func([]string) (string, string, bool) { return "", "", false }
	spec := &contract.PlanRuntime{Name: "go", Version: "1.22", Source: "managed"}
	log := func(string) {}

	dataDir := t.TempDir()
	corrupt.Store(true)
	if _, err := (&Golang{DataDir: dataDir, Mirror: mirror.URL, SystemGo: noSystem}).Ensure(context.Background(), spec, native.RuntimeOptions{Log: log}); err == nil {
		t.Fatal("a corrupt download must not be used")
	}
	if len(InstalledGoVersions(filepath.Join(dataDir, "runtimes", "go"))) != 0 {
		t.Fatal("nothing should be installed")
	}
	corrupt.Store(false)
	app := t.TempDir()
	g := &Golang{DataDir: dataDir, Mirror: mirror.URL, SystemGo: noSystem}
	rt, err := g.Ensure(context.Background(), spec, native.RuntimeOptions{Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err)
	}
	root := filepath.Join(dataDir, "runtimes", "go", version)
	if rt.Version != version || rt.Source != "managed" || rt.Env["GOTOOLCHAIN"] != "local" || rt.Env["GOMODCACHE"] != filepath.Join(dataDir, "cache", "go", "mod") {
		t.Fatal(rt)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "go", Args: []string{"build"}}); cmd != filepath.Join(root, "bin", exeName("go")) {
		t.Fatal(cmd)
	}
	// The app's build: .exe on Windows until it exists.
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "./.selfhost/bin/api", Args: []string{}}); cmd != exeName(filepath.Join(app, ".selfhost", "bin", "api")) {
		t.Fatal(cmd)
	}
	// Installed once: a second deployment doesn't download again.
	before := downloads.Load()
	if _, err := (&Golang{DataDir: dataDir, Mirror: mirror.URL, SystemGo: noSystem}).Ensure(context.Background(), spec, native.RuntimeOptions{Log: log}); err != nil || downloads.Load() != before {
		t.Fatal(err, downloads.Load())
	}
	// Offline: the installed Go, if new enough; else the computer's; else a reason.
	offline.Store(true)
	var logs []string
	rt, err = (&Golang{DataDir: dataDir, Mirror: mirror.URL, SystemGo: noSystem}).Ensure(context.Background(), spec,
		native.RuntimeOptions{Log: func(l string) { logs = append(logs, l) }})
	if err != nil || rt.Version != version || !strings.Contains(strings.Join(logs, "\n"), "Using already installed Go "+version) {
		t.Fatal(err, logs)
	}
	newer := &contract.PlanRuntime{Name: "go", Version: "1.30"}
	system := func([]string) (string, string, bool) { return "/usr/bin/go", "1.31.0", true }
	if rt, err := (&Golang{DataDir: dataDir, Mirror: mirror.URL, SystemGo: system}).Ensure(context.Background(), newer, native.RuntimeOptions{Log: log}); err != nil || rt.Source != "system" {
		t.Fatal(err, rt)
	}
	if _, err := (&Golang{DataDir: dataDir, Mirror: mirror.URL, SystemGo: noSystem}).Ensure(context.Background(), newer, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "Go 1.30 or newer isn't available") {
		t.Fatal(err)
	}
}

// Against go.dev (SELFHOST_GO_DOWNLOAD_TEST=1): a real Go builds and runs a small app.
func TestRealGo(t *testing.T) {
	if os.Getenv("SELFHOST_GO_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_GO_DOWNLOAD_TEST=1 to download Go from go.dev")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	_ = os.WriteFile(filepath.Join(app, "go.mod"), []byte("module example.com/hello\n\ngo 1.22\n"), 0o644)
	_ = os.WriteFile(filepath.Join(app, "main.go"), []byte("package main\n\nimport (\"fmt\"; \"runtime\")\n\nfunc main() { fmt.Println(\"hello from\", runtime.Version()) }\n"), 0o644)
	rt, err := (&Golang{DataDir: dataDir}).Ensure(context.Background(), &contract.PlanRuntime{Name: "go", Version: "1.22"},
		native.RuntimeOptions{Workdir: app, Log: func(l string) { t.Log(l) }})
	if err != nil {
		t.Fatal(err)
	}
	env := os.Environ()
	for k, v := range rt.Env {
		env = append(env, k+"="+v)
	}
	run := func(s contract.Step) string {
		cmd, args, _ := rt.Resolve(s)
		c := exec.Command(cmd, args...)
		c.Dir, c.Env = app, env
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatal(cmd, args, string(out), err)
		}
		return strings.TrimSpace(string(out))
	}
	run(contract.Step{Command: "go", Args: []string{"build", "-o", ".selfhost/bin/", "."}})
	out := run(contract.Step{Command: "./.selfhost/bin/hello", Args: []string{}})
	if out != "hello from go"+rt.Version {
		t.Fatal(out)
	}
	t.Log(runtime.GOOS, rt.Version, "→", out)
}
