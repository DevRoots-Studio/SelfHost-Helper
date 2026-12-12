package runtimes

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

func TestPythonHelpers(t *testing.T) {
	if a, _ := UVAsset("windows", "amd64"); a != "uv-x86_64-pc-windows-msvc.zip" {
		t.Fatal(a)
	}
	if a, _ := UVAsset("darwin", "arm64"); a != "uv-aarch64-apple-darwin.tar.gz" {
		t.Fatal(a)
	}
	if got := strings.Join(WithInterpreter([]string{"venv", "--allow-existing", ".venv"}, "/py"), " "); got != "venv --python /py --allow-existing .venv" {
		t.Fatal(got)
	}
	for _, args := range [][]string{{"pip", "install", "x"}, {"sync", "-p", "3.11"}, {"venv", "--python=3.12"}} {
		if got := WithInterpreter(args, "/py"); strings.Join(got, " ") != strings.Join(args, " ") {
			t.Fatal(got)
		}
	}
}

// A fake uv: Python 3.12 is "installed" once asked for; the runtime resolves into the app's .venv.
func TestManagedPython(t *testing.T) {
	dataDir, app := t.TempDir(), t.TempDir()
	uvDir := filepath.Join(dataDir, "tools", "uv", UVVersion)
	_ = os.MkdirAll(uvDir, 0o755)
	_ = os.WriteFile(filepath.Join(uvDir, exeName("uv")), nil, 0o755)
	_ = os.WriteFile(filepath.Join(uvDir, download.InstallMarker), nil, 0o644)
	installed := false
	var calls []string
	provider := &Python{DataDir: dataDir, Run: func(_ context.Context, uv string, args []string, env []string) (string, error) {
		calls = append(calls, strings.Join(args, " "))
		joined := strings.Join(env, "\n")
		if !strings.Contains(joined, "UV_PYTHON_INSTALL_DIR="+filepath.Join(dataDir, "runtimes", "python")) {
			t.Fatal("uv must keep Pythons in the data folder")
		}
		switch {
		case args[1] == "install":
			installed = true
			return "", nil
		case args[1] == "find" && installed && args[len(args)-1] == "--show-version":
			return "3.12.8\n", nil
		case args[1] == "find" && installed:
			return "/data/python/3.12/bin/python3\n", nil
		}
		return "", os.ErrNotExist
	}}
	var logs []string
	rt, err := provider.Ensure(context.Background(), &contract.PlanRuntime{Name: "python", Version: "3.12"},
		native.RuntimeOptions{Workdir: app, Log: func(l string) { logs = append(logs, l) }})
	if err != nil {
		t.Fatal(err, calls)
	}
	if rt.Version != "3.12.8" || rt.Source != "managed" || rt.Env["VIRTUAL_ENV"] != filepath.Join(app, ".venv") || rt.Env["UV_PYTHON_DOWNLOADS"] != "never" {
		t.Fatal(rt)
	}
	if !strings.Contains(strings.Join(logs, "\n"), "Getting Python 3.12") {
		t.Fatal(logs)
	}
	uv := filepath.Join(uvDir, exeName("uv"))
	if cmd, args, _ := rt.Resolve(contract.Step{Command: "uv", Args: []string{"venv", ".venv"}}); cmd != uv || args[2] != "/data/python/3.12/bin/python3" {
		t.Fatal(cmd, args)
	}
	if cmd, args, _ := rt.Resolve(contract.Step{Command: "pip", Args: []string{"install", "x"}}); cmd != uv || args[0] != "pip" {
		t.Fatal(cmd, args)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "python", Args: []string{}}); cmd != "/data/python/3.12/bin/python3" {
		t.Fatal(cmd)
	}
	// Once the .venv exists, its programs are used.
	_ = os.MkdirAll(VenvBin(app), 0o755)
	for _, name := range []string{"python", "gunicorn"} {
		_ = os.WriteFile(filepath.Join(VenvBin(app), exeName(name)), nil, 0o755)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "gunicorn", Args: []string{}}); cmd != filepath.Join(VenvBin(app), exeName("gunicorn")) {
		t.Fatal(cmd)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "python", Args: []string{}}); cmd != filepath.Join(VenvBin(app), exeName("python")) {
		t.Fatal(cmd)
	}
	// Nothing anywhere: it says why.
	none := &Python{DataDir: dataDir, Run: func(context.Context, string, []string, []string) (string, error) { return "", os.ErrNotExist }}
	if _, err := none.Ensure(context.Background(), &contract.PlanRuntime{Name: "python", Version: "3.11"}, native.RuntimeOptions{Log: func(string) {}}); err == nil ||
		!strings.Contains(err.Error(), "Python 3.11 isn't available") {
		t.Fatal(err)
	}
}

// Against GitHub and python-build-standalone (SELFHOST_PYTHON_DOWNLOAD_TEST=1): real uv, a real
// Python, and a .venv with a package in it.
func TestRealPython(t *testing.T) {
	if os.Getenv("SELFHOST_PYTHON_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_PYTHON_DOWNLOAD_TEST=1 to download uv and Python")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	var logs []string
	log := func(l string) { logs = append(logs, l) }
	rt, err := (&Python{DataDir: dataDir}).Ensure(context.Background(), &contract.PlanRuntime{Name: "python", Version: "3.12"},
		native.RuntimeOptions{Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err, logs)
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
	run(contract.Step{Command: "uv", Args: []string{"venv", "--allow-existing", ".venv"}})
	run(contract.Step{Command: "uv", Args: []string{"pip", "install", "six==1.16.0"}})
	out := run(contract.Step{Command: "python", Args: []string{"-c", "import sys, six; print(sys.version.split()[0], six.__version__, sys.prefix)"}})
	if !strings.HasPrefix(out, "3.12.") || !strings.Contains(out, "1.16.0") || !strings.Contains(out, ".venv") {
		t.Fatal(out)
	}
	t.Log(runtime.GOOS, rt.Version, rt.Source, "→", out)
}
