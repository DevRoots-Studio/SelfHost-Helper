package runtimes

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// The pinned rustup and the channel rule are the TypeScript engine's.
func TestRustLikeTypeScript(t *testing.T) {
	module, _ := filepath.Abs("../../../apps/daemon/dist/modules/toolchain/runtimes/rust-install.js")
	if _, err := os.Stat(module); err != nil {
		t.Skip("build apps/daemon first")
	}
	channels := []string{"stable", "beta", "nightly", "1.82", "1.82.0", "nightly-2026-01-15", "1.82.0-2026-01-15", "stable-x86_64", "../x", "1", "1.2.3.4", ""}
	input, _ := json.Marshal(channels)
	out, err := exec.Command("node", "-e", `import(require("node:url").pathToFileURL(process.argv[1])).then(m => console.log(JSON.stringify({
		rustup: m.RUSTUP, channels: JSON.parse(process.argv[2]).map(m.isChannel)})))`, module, string(input)).Output()
	if err != nil {
		t.Skip(err)
	}
	var want struct {
		Rustup struct {
			Version string
			Sha256  map[string]string
		}
		Channels []bool
	}
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatal(err)
	}
	if want.Rustup.Version != RustupVersion || !reflect.DeepEqual(want.Rustup.Sha256, RustupSHA256) {
		t.Fatal("rustup pins differ")
	}
	for i, c := range channels {
		if IsRustChannel(c) != want.Channels[i] {
			t.Errorf("%q: %v, TypeScript %v", c, IsRustChannel(c), want.Channels[i])
		}
	}
}

// A fake rustup: set up once, a toolchain installed once, the app's build resolved; then the
// computer's cargo when rustup can't be had.
func TestManagedRust(t *testing.T) {
	target, err := RustTarget(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		t.Skip(err)
	}
	init := []byte("fake rustup-init")
	sum := sha256.Sum256(init)
	saved := RustupSHA256[target]
	RustupSHA256[target] = hex.EncodeToString(sum[:])
	defer func() { RustupSHA256[target] = saved }()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/archive/"+RustupVersion+"/"+target+"/rustup-init") {
			_, _ = w.Write(init)
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()
	dataDir, app := t.TempDir(), t.TempDir()
	cargoBinDir := filepath.Join(dataDir, "runtimes", "rust", "cargo", "bin")
	var calls []string
	toolchains := ""
	fake := func(_ context.Context, file string, args []string, env []string) (string, error) {
		call := filepath.Base(file) + " " + strings.Join(args, " ")
		calls = append(calls, call)
		if !strings.Contains(strings.Join(env, "\n"), "RUSTUP_HOME="+filepath.Join(dataDir, "runtimes", "rust", "rustup")) && filepath.Base(file) != "cargo" {
			t.Errorf("%s runs outside the data folder", call)
		}
		switch {
		case strings.HasPrefix(filepath.Base(file), "rustup-init"):
			_ = os.MkdirAll(cargoBinDir, 0o755)
			return "", os.WriteFile(filepath.Join(cargoBinDir, exeName("rustup")), nil, 0o755)
		case strings.Join(args, " ") == "toolchain list":
			return toolchains, nil
		case len(args) > 1 && args[1] == "install":
			toolchains += args[2] + "-" + target + "\n"
			return "", nil
		case len(args) > 0 && args[0] == "run":
			return "rustc 1.91.1 (ed61e7d7e 2026-11-07)\n", nil
		}
		return "", errors.New("unexpected " + call)
	}
	r := &Rust{DataDir: dataDir, Dist: server.URL, Run: fake}
	var logs []string
	log := func(l string) { logs = append(logs, l) }
	rt, err := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "rust", Version: "1.91.1"}, native.RuntimeOptions{Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err, calls)
	}
	if rt.Version != "1.91.1" || rt.Env["RUSTUP_TOOLCHAIN"] != "1.91.1" || rt.Env["RUSTUP_AUTO_INSTALL"] != "0" ||
		!strings.Contains(strings.Join(logs, "\n"), "Getting Rust 1.91.1") {
		t.Fatal(rt, logs)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "cargo", Args: []string{"build"}}); cmd != filepath.Join(cargoBinDir, exeName("cargo")) {
		t.Fatal(cmd)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "./.selfhost/target/release/api", Args: []string{}}); cmd != exeName(filepath.Join(app, ".selfhost", "target", "release", "api")) {
		t.Fatal(cmd)
	}
	// A second deployment: no setup, no install.
	calls = nil
	if _, err := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "rust", Version: "1.91.1"}, native.RuntimeOptions{Log: log}); err != nil ||
		strings.Contains(strings.Join(calls, "\n"), "install") || strings.Contains(strings.Join(calls, "\n"), "rustup-init") {
		t.Fatal(err, calls)
	}
	// Something that isn't a channel builds with stable.
	if rt, _ := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "rust", Version: "../evil"}, native.RuntimeOptions{Log: log}); rt.Env["RUSTUP_TOOLCHAIN"] != "stable" {
		t.Fatal(rt.Env)
	}
	// rustup can't be had: the computer's cargo, else a reason.
	broken := &Rust{DataDir: t.TempDir(), Dist: server.URL + "/missing", Run: func(_ context.Context, file string, args []string, _ []string) (string, error) {
		if file == "cargo" {
			return "cargo 1.85.0 (d73d2caf9 2026-01-30)\n", nil
		}
		return "", errors.New("no")
	}}
	if rt, err := broken.Ensure(context.Background(), &contract.PlanRuntime{Name: "rust", Version: "stable"}, native.RuntimeOptions{Log: log}); err != nil || rt.Source != "system" || rt.Version != "1.85.0" {
		t.Fatal(err)
	}
	broken.Run = func(context.Context, string, []string, []string) (string, error) { return "", errors.New("no") }
	if _, err := broken.Ensure(context.Background(), &contract.PlanRuntime{Name: "rust", Version: "stable"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "Rust stable isn't available") {
		t.Fatal(err)
	}
}

// Against static.rust-lang.org (SELFHOST_RUST_DOWNLOAD_TEST=1): real rustup installs a toolchain;
// on Linux and macOS it builds and runs an app (Windows needs the MSVC linker for that).
func TestRealRust(t *testing.T) {
	if os.Getenv("SELFHOST_RUST_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_RUST_DOWNLOAD_TEST=1 to download rustup and a toolchain")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	rt, err := (&Rust{DataDir: dataDir}).Ensure(context.Background(), &contract.PlanRuntime{Name: "rust", Version: "stable"},
		native.RuntimeOptions{Workdir: app, Log: func(l string) {
			if !strings.Contains(l, "%") {
				t.Log(l)
			}
		}})
	if err != nil {
		t.Fatal(err)
	}
	if rt.Source != "managed" {
		t.Fatal(rt.Source)
	}
	run := func(s contract.Step) string {
		cmd, args, _ := rt.Resolve(s)
		c := exec.Command(cmd, args...)
		c.Dir, c.Env = app, os.Environ()
		for k, v := range rt.Env {
			c.Env = append(c.Env, k+"="+v)
		}
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatal(cmd, args, string(out), err)
		}
		return strings.TrimSpace(string(out))
	}
	if v := run(contract.Step{Command: "cargo", Args: []string{"--version"}}); !strings.HasPrefix(v, "cargo ") {
		t.Fatal(v)
	}
	if runtime.GOOS == "windows" {
		t.Log(runtime.GOOS, rt.Version, "(toolchain only)")
		return
	}
	_ = os.WriteFile(filepath.Join(app, "Cargo.toml"), []byte("[package]\nname = \"hello\"\nversion = \"0.1.0\"\nedition = \"2021\"\n"), 0o644)
	_ = os.MkdirAll(filepath.Join(app, "src"), 0o755)
	_ = os.WriteFile(filepath.Join(app, "src", "main.rs"), []byte(`fn main() { println!("hello from rust"); }`), 0o644)
	run(contract.Step{Command: "cargo", Args: []string{"build", "--release", "--target-dir", ".selfhost/target", "--bin", "hello"}})
	if out := run(contract.Step{Command: "./.selfhost/target/release/hello", Args: []string{}}); out != "hello from rust" {
		t.Fatal(out)
	}
	t.Log(runtime.GOOS, rt.Version, "→ built and ran")
}
