package runtimes

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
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

// The pinned builds are the TypeScript engine's, digest for digest.
func TestRubyBuildsLikeTypeScript(t *testing.T) {
	module, _ := filepath.Abs("../../../apps/daemon/dist/modules/toolchain/runtimes/ruby-install.js")
	if _, err := os.Stat(module); err != nil {
		t.Skip("build apps/daemon first")
	}
	out, err := exec.Command("node", "-e", `import(require("node:url").pathToFileURL(process.argv[1])).then(m => console.log(JSON.stringify(m.RUBY_BUILDS)))`, module).Output()
	if err != nil {
		t.Skip(err)
	}
	var want map[string]map[string]struct{ Version, Path, Sha256, Root string }
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatal(err)
	}
	got := map[string]map[string]struct{ Version, Path, Sha256, Root string }{}
	for minor, builds := range RubyBuilds {
		got[minor] = map[string]struct{ Version, Path, Sha256, Root string }{}
		for key, b := range builds {
			got[minor][key] = struct{ Version, Path, Sha256, Root string }{b.Version, b.Path, b.SHA256, b.Root}
		}
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("builds differ:\n%v\n%v", got, want)
	}
}

func TestManagedRuby(t *testing.T) {
	key := rubyPlatformKeys[runtime.GOOS+"-"+runtime.GOARCH]
	if key == "" {
		t.Skip("no Ruby builds here")
	}
	if RubyMinor("ruby-3.3.4") != "3.3" || RubyMinor("x") != "" {
		t.Fatal("minor")
	}
	files := map[string]string{"portable-ruby/3.4.6/bin/" + exeName("ruby"): "", "portable-ruby/3.4.6/bin/bundle": ""}
	var archive []byte
	if runtime.GOOS == "windows" {
		archive = zipOf(files)
	} else {
		archive = tarGz(files)
	}
	sum := sha256.Sum256(archive)
	builds := map[string]map[string]RubyBuild{"3.4": {key: {Version: "3.4.6", Path: "/r/ruby.archive", SHA256: hex.EncodeToString(sum[:]), Root: "portable-ruby/3.4.6"}}}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/r/ruby.archive" {
			_, _ = w.Write(archive)
			return
		}
		http.NotFound(w, r)
	}))
	defer server.Close()
	dataDir, app := t.TempDir(), t.TempDir()
	noSystem := func([]string) (string, string, bool) { return "", "", false }
	r := &Ruby{DataDir: dataDir, Mirror: server.URL, Builds: builds, SystemRuby: noSystem}
	var logs []string
	log := func(l string) { logs = append(logs, l) }
	rt, err := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "ruby", Version: "3.4.1"}, native.RuntimeOptions{Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(dataDir, "runtimes", "ruby", "3.4.6")
	ruby := filepath.Join(home, "bin", exeName("ruby"))
	if rt.Version != "3.4.6" || rt.Env["BUNDLE_PATH"] != filepath.Join(app, "vendor", "bundle") || rt.Env["GEM_HOME"] != filepath.Join(dataDir, "cache", "ruby", "gems", "3.4") ||
		!strings.Contains(strings.Join(logs, "\n"), "Using Ruby 3.4.6 for 3.4.1") {
		t.Fatal(rt, logs)
	}
	if cmd, args, _ := rt.Resolve(contract.Step{Command: "bundle", Args: []string{"install"}}); cmd != ruby || args[0] != filepath.Join(home, "bin", "bundle") || args[1] != "install" {
		t.Fatal(cmd, args)
	}
	// No build for 3.2: the computer's 3.2, else a reason; flexible plans take the default.
	if _, err := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "ruby", Version: "3.2"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "Ruby 3.2 isn't available: no managed build of Ruby 3.2. Run the app in Docker") {
		t.Fatal(err)
	}
	yes := true
	if rt, err := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "ruby", Version: "3.2", Flexible: &yes}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "3.4.6" {
		t.Fatal(err)
	}
	r.SystemRuby = func([]string) (string, string, bool) { return "/usr/bin/ruby", "3.2.3", true }
	if rt, err := r.Ensure(context.Background(), &contract.PlanRuntime{Name: "ruby", Version: "3.2"}, native.RuntimeOptions{Log: log}); err != nil || rt.Source != "system" {
		t.Fatal(err)
	}
}

// Against GitHub (SELFHOST_RUBY_DOWNLOAD_TEST=1): the real pinned build runs Ruby and Bundler.
func TestRealRuby(t *testing.T) {
	if os.Getenv("SELFHOST_RUBY_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_RUBY_DOWNLOAD_TEST=1 to download Ruby")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	rt, err := (&Ruby{DataDir: dataDir, SystemRuby: func([]string) (string, string, bool) { return "", "", false }}).Ensure(context.Background(),
		&contract.PlanRuntime{Name: "ruby", Version: "3.4"}, native.RuntimeOptions{Workdir: app, Log: func(l string) {
			if !strings.Contains(l, "%") {
				t.Log(l)
			}
		}})
	if err != nil {
		t.Fatal(err)
	}
	run := func(s contract.Step) string {
		cmd, args, _ := rt.Resolve(s)
		c := exec.Command(cmd, args...)
		c.Dir, c.Env = app, os.Environ()
		for k, v := range rt.Env {
			c.Env = append(c.Env, k+"="+v)
		}
		c.Env = append(c.Env, "PATH="+strings.Join(rt.PathDirs, string(os.PathListSeparator))+string(os.PathListSeparator)+os.Getenv("PATH"))
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatal(cmd, args, string(out), err)
		}
		return strings.TrimSpace(string(out))
	}
	out := run(contract.Step{Command: "ruby", Args: []string{"-ropenssl", "-ryaml", "-e", "puts RUBY_VERSION + ' ' + OpenSSL::VERSION"}})
	if !strings.HasPrefix(out, rt.Version+" ") {
		t.Fatal(out)
	}
	if v := run(contract.Step{Command: "bundle", Args: []string{"--version"}}); !strings.Contains(v, "Bundler version") {
		t.Fatal(v)
	}
	t.Log(runtime.GOOS, rt.Version, "→", out)
}
