package runtimes

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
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

const sampleWindowsReleases = `{"8.4":{"version":"8.4.15","ts-vs17-x64":{"zip":{"path":"php-8.4.15-Win32-vs17-x64.zip","sha256":"t"}},
	"nts-vs17-x86":{"zip":{"path":"x86.zip","sha256":"x"}},"nts-vs17-x64":{"zip":{"path":"php-8.4.15-nts-Win32-vs17-x64.zip","sha256":"n"}},
	"nts-vc15-x64":{"zip":{"path":"older.zip","sha256":"o"}}},"8.3":{"version":"8.3.28","nts-vs16-x64":{"zip":{"path":7}}}}`

// The pinned builds, Composer, php.ini and the Windows pick are the TypeScript engine's.
func TestPHPLikeTypeScript(t *testing.T) {
	module, _ := filepath.Abs("../../../apps/daemon/dist/modules/toolchain/runtimes/php-install.js")
	if _, err := os.Stat(module); err != nil {
		t.Skip("build apps/daemon first")
	}
	script := `import(require("node:url").pathToFileURL(process.argv[1])).then(m => console.log(JSON.stringify({
		builds: m.STATIC_PHP_BUILDS, composer: m.COMPOSER, ini: m.windowsPhpIni(),
		w84: m.pickWindowsPhp(JSON.parse(process.argv[2]), "8.4") ?? null, w83: m.pickWindowsPhp(JSON.parse(process.argv[2]), "8.3") ?? null})))`
	out, err := exec.Command("node", "-e", script, module, sampleWindowsReleases).Output()
	if err != nil {
		t.Skip(err)
	}
	type build struct{ Version, File, Sha256 string }
	var want struct {
		Builds   map[string]map[string]build
		Composer struct{ Version, Sha256 string }
		Ini      string
		W84, W83 *build
	}
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatal(err)
	}
	got := map[string]map[string]build{}
	for minor, builds := range StaticPHPBuilds {
		got[minor] = map[string]build{}
		for key, b := range builds {
			got[minor][key] = build{b.Version, b.File, b.SHA256}
		}
	}
	if !reflect.DeepEqual(got, want.Builds) || want.Composer.Version != ComposerVersion || want.Composer.Sha256 != ComposerSHA256 || want.Ini != WindowsPHPIni() {
		t.Fatal("tables differ")
	}
	w84 := PickWindowsPHP([]byte(sampleWindowsReleases), "8.4")
	if w84 == nil || want.W84 == nil || *w84 != (PHPBuild{want.W84.Version, want.W84.File, want.W84.Sha256}) || w84.File != "php-8.4.15-nts-Win32-vs17-x64.zip" {
		t.Fatal(w84, want.W84)
	}
	if PickWindowsPHP([]byte(sampleWindowsReleases), "8.3") != nil || want.W83 != nil {
		t.Fatal("8.3 has no usable build")
	}
}

func TestManagedPHP(t *testing.T) {
	if runtime.GOOS == "windows" || staticPHPKeys[runtime.GOOS+"-"+runtime.GOARCH] == "" {
		t.Skip("the static builds are for Linux and macOS")
	}
	key := staticPHPKeys[runtime.GOOS+"-"+runtime.GOARCH]
	archive := tarGz(map[string]string{"php": "#!/bin/sh\n"})
	phar := []byte("<?php // composer")
	hexOf := func(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/php/php-8.4.23.tar.gz":
			_, _ = w.Write(archive)
		case "/composer/" + ComposerVersion + "/composer.phar":
			_, _ = w.Write(phar)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	// Composer's digest is pinned, so the fake phar is refused; then one already installed is used.
	dataDir, app := t.TempDir(), t.TempDir()
	builds := map[string]map[string]PHPBuild{"8.4": {key: {Version: "8.4.23", File: "php-8.4.23.tar.gz", SHA256: hexOf(archive)}}}
	noSystem := func([]string) (string, string, bool) { return "", "", false }
	p := &PHP{DataDir: dataDir, StaticDist: server.URL + "/php", ComposerDist: server.URL + "/composer", Builds: builds, SystemPHP: noSystem}
	log := func(string) {}
	if _, err := p.Ensure(context.Background(), &contract.PlanRuntime{Name: "php", Version: "8.4"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "Couldn't get Composer") {
		t.Fatal("a phar that isn't the pinned one must be refused:", err)
	}
	// Composer already in place (as the real pin would leave it): PHP resolves around it.
	cdir := filepath.Join(dataDir, "tools", "composer", ComposerVersion)
	_ = os.MkdirAll(cdir, 0o755)
	_ = os.WriteFile(filepath.Join(cdir, "composer.phar"), phar, 0o644)
	_ = stamp(cdir)
	p = &PHP{DataDir: dataDir, StaticDist: server.URL + "/php", Builds: builds, SystemPHP: noSystem}
	rt, err := p.Ensure(context.Background(), &contract.PlanRuntime{Name: "php", Version: "8.4.1"}, native.RuntimeOptions{Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err)
	}
	php := filepath.Join(dataDir, "runtimes", "php", "8.4.23", "php")
	if rt.Version != "8.4.23" || rt.Env["PHPRC"] != "" || rt.Env["PHP_CLI_SERVER_WORKERS"] != "4" || rt.Env["COMPOSER_HOME"] != filepath.Join(dataDir, "cache", "composer", "home") ||
		rt.PathDirs[2] != filepath.Join(app, "vendor", "bin") {
		t.Fatal(rt)
	}
	if cmd, args, _ := rt.Resolve(contract.Step{Command: "composer", Args: []string{"install"}}); cmd != php || args[0] != filepath.Join(cdir, "composer.phar") {
		t.Fatal(cmd, args)
	}
	// No build for 8.2: the computer's, else a reason; flexible plans take the default.
	if _, err := p.Ensure(context.Background(), &contract.PlanRuntime{Name: "php", Version: "8.2"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "PHP 8.2 isn't available: no managed build of PHP 8.2.") {
		t.Fatal(err)
	}
	yes := true
	if rt, err := p.Ensure(context.Background(), &contract.PlanRuntime{Name: "php", Version: "8.2", Flexible: &yes}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "8.4.23" {
		t.Fatal(err)
	}
	// Offline: the installed build.
	server.Close()
	var logs []string
	p = &PHP{DataDir: dataDir, StaticDist: server.URL + "/php", Builds: map[string]map[string]PHPBuild{"8.4": {key: {Version: "8.4.99", File: "x.tar.gz", SHA256: "00"}}}, SystemPHP: noSystem}
	if rt, err := p.Ensure(context.Background(), &contract.PlanRuntime{Name: "php", Version: "8.4"}, native.RuntimeOptions{Log: func(l string) { logs = append(logs, l) }}); err != nil ||
		rt.Version != "8.4.23" || !strings.Contains(fmt.Sprint(logs), "Using the already installed PHP 8.4.23") {
		t.Fatal(err, logs)
	}
}

// Against static-php.dev or windows.php.net, and getcomposer.org (SELFHOST_PHP_DOWNLOAD_TEST=1).
func TestRealPHP(t *testing.T) {
	if os.Getenv("SELFHOST_PHP_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_PHP_DOWNLOAD_TEST=1 to download PHP and Composer")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	rt, err := (&PHP{DataDir: dataDir, SystemPHP: func([]string) (string, string, bool) { return "", "", false }}).Ensure(context.Background(),
		&contract.PlanRuntime{Name: "php", Version: "8.4"}, native.RuntimeOptions{Workdir: app, Log: func(l string) {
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
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatal(cmd, args, string(out), err)
		}
		return strings.TrimSpace(string(out))
	}
	out := run(contract.Step{Command: "php", Args: []string{"-r", "echo PHP_VERSION, ' ', extension_loaded('openssl') ? 'openssl' : 'no-openssl', ' ', extension_loaded('mbstring') ? 'mbstring' : 'no-mbstring';"}})
	if out != rt.Version+" openssl mbstring" {
		t.Fatal(out)
	}
	if v := run(contract.Step{Command: "composer", Args: []string{"--version", "--no-ansi"}}); !strings.Contains(v, "Composer version "+ComposerVersion) {
		t.Fatal(v)
	}
	t.Log(runtime.GOOS, rt.Version, "→", out)
}
