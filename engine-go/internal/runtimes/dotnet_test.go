package runtimes

import (
	"context"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"fmt"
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

// The version rules agree with the TypeScript engine's, case by case.
func TestDotnetVersionsLikeTypeScript(t *testing.T) {
	module, _ := filepath.Abs("../../../apps/daemon/dist/modules/toolchain/runtimes/dotnet-install.js")
	if _, err := os.Stat(module); err != nil {
		t.Skip("build apps/daemon first")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no node")
	}
	versions := []string{"8.0.404", "8.0.410", "8.0.399", "8.0.500", "9.0.100-rc.2.24474.11", "9.0.100", "9.0", "10.0.100", "8.0", "8", "8.0.4x", "1.2.3.4"}
	type pair struct {
		A, B    string
		Compare int  `json:"compare"`
		Matches bool `json:"matches"`
	}
	var pairs []pair
	for _, a := range versions {
		for _, b := range versions {
			pairs = append(pairs, pair{A: a, B: b, Compare: CompareDotnet(a, b), Matches: SdkMatches(a, b)})
		}
	}
	input, _ := json.Marshal(pairs)
	script := `import(require("node:url").pathToFileURL(process.argv[1])).then(m => {
		const pairs = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
		console.log(JSON.stringify(pairs.map(p => ({A: p.A, B: p.B, compare: Math.sign(m.compareVersions(p.A, p.B)), matches: m.sdkMatches(p.A, p.B)}))));
	})`
	cmd := exec.Command("node", "-e", script, module)
	cmd.Stdin = strings.NewReader(string(input))
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	var want []pair
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatal(err, string(out))
	}
	sign := func(n int) int {
		switch {
		case n > 0:
			return 1
		case n < 0:
			return -1
		}
		return 0
	}
	for i, w := range want {
		if sign(pairs[i].Compare) != w.Compare || pairs[i].Matches != w.Matches {
			t.Errorf("%s vs %s: compare %d matches %v, TypeScript %d %v", w.A, w.B, sign(pairs[i].Compare), pairs[i].Matches, w.Compare, w.Matches)
		}
	}
}

func TestDotnetHelpers(t *testing.T) {
	if r, _ := DotnetRid("darwin", "arm64"); r != "osx-arm64" {
		t.Fatal(r)
	}
	body := []byte(`{"releases":[
		{"sdks":[{"version":"8.0.410","files":[{"rid":"linux-x64","name":"dotnet-sdk-linux-x64.tar.gz","url":"u410","hash":"h"}]},
		         {"version":"8.0.304","files":[{"rid":"linux-x64","name":"dotnet-sdk-linux-x64.tar.gz","url":"u304","hash":"h"}]}]},
		{"sdks":[{"version":"8.0.404","files":[{"rid":"linux-x64","name":"dotnet-sdk-linux-x64.zip","url":"zip","hash":"h"},{"rid":"linux-x64","name":"dotnet-sdk-linux-x64.tar.gz","url":"u404","hash":"h"}]},
		         {"version":"8.0.405","files":[{"rid":"win-x64","name":"dotnet-sdk-win-x64.zip","url":"w405","hash":"h"}]}]}]}`)
	for _, c := range []struct{ wanted, rid, url string }{
		{"8.0", "linux-x64", "u410"}, {"8.0.404", "linux-x64", "u404"}, {"8.0.400", "linux-x64", "u410"},
		{"8.0.300", "linux-x64", "u304"}, {"8.0.404", "win-x64", "w405"},
	} {
		if s := PickSdk(body, c.wanted, c.rid); s == nil || s.URL != c.url {
			t.Errorf("%s on %s: %+v, want %s", c.wanted, c.rid, s, c.url)
		}
	}
	if PickSdk(body, "9.0", "linux-x64") != nil {
		t.Fatal("no 9.0 here")
	}
}

// A fake release metadata server: download, verify, reuse, and the offline fallback.
func TestManagedDotnet(t *testing.T) {
	rid, err := DotnetRid(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		t.Skip(err)
	}
	ext := ".tar.gz"
	if runtime.GOOS == "windows" {
		ext = ".zip"
	}
	files := map[string]string{exeName("dotnet"): "", "sdk/8.0.404/dotnet.dll": ""}
	var archive []byte
	if runtime.GOOS == "windows" {
		archive = zipOf(files)
	} else {
		archive = tarGz(files)
	}
	sum := sha512.Sum512(archive)
	var offline atomic.Bool
	var downloads atomic.Int32
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if offline.Load() {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		switch r.URL.Path {
		case "/8.0/releases.json":
			fmt.Fprintf(w, `{"releases":[{"sdks":[{"version":"8.0.404","files":[{"rid":%q,"name":"dotnet-sdk%s","url":"%s/sdk","hash":%q}]}]}]}`,
				rid, ext, server.URL, hex.EncodeToString(sum[:]))
		case "/sdk":
			downloads.Add(1)
			_, _ = w.Write(archive)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	dataDir := t.TempDir()
	d := &Dotnet{DataDir: dataDir, Metadata: server.URL}
	log := func(string) {}
	rt, err := d.Ensure(context.Background(), &contract.PlanRuntime{Name: "dotnet", Version: "8.0"}, native.RuntimeOptions{Log: log})
	if err != nil {
		t.Fatal(err)
	}
	home := filepath.Join(dataDir, "runtimes", "dotnet", "8.0.404")
	if rt.Version != "8.0.404" || rt.Env["DOTNET_ROOT"] != home || rt.Env["NUGET_PACKAGES"] != filepath.Join(dataDir, "cache", "nuget", "packages") || rt.Env["MSBUILDDISABLENODEREUSE"] != "1" {
		t.Fatal(rt)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "dotnet", Args: []string{"publish"}}); cmd != filepath.Join(home, exeName("dotnet")) {
		t.Fatal(cmd)
	}
	if _, err := d.Ensure(context.Background(), &contract.PlanRuntime{Name: "dotnet", Version: "8.0.400"}, native.RuntimeOptions{Log: log}); err != nil || downloads.Load() != 1 {
		t.Fatal(err, downloads.Load())
	}
	offline.Store(true)
	var logs []string
	if rt, err := d.Ensure(context.Background(), &contract.PlanRuntime{Name: "dotnet", Version: "8.0"}, native.RuntimeOptions{Log: func(l string) { logs = append(logs, l) }}); err != nil ||
		rt.Version != "8.0.404" || !strings.Contains(strings.Join(logs, "\n"), "Using the already installed .NET SDK 8.0.404") {
		t.Fatal(err, logs)
	}
	yes := true
	if rt, err := d.Ensure(context.Background(), &contract.PlanRuntime{Name: "dotnet", Version: "10.0", Flexible: &yes}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "8.0.404" {
		t.Fatal(err)
	}
	if _, err := d.Ensure(context.Background(), &contract.PlanRuntime{Name: "dotnet", Version: "10.0"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "The .NET SDK 10.0 isn't available") {
		t.Fatal(err)
	}
}

// Against Microsoft's servers (SELFHOST_DOTNET_DOWNLOAD_TEST=1): a real SDK publishes and runs a
// console app the way the detector plans it.
func TestRealDotnet(t *testing.T) {
	if os.Getenv("SELFHOST_DOTNET_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_DOTNET_DOWNLOAD_TEST=1 to download the .NET SDK")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	_ = os.WriteFile(filepath.Join(app, "Hello.csproj"), []byte(`<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings></PropertyGroup></Project>`), 0o644)
	_ = os.WriteFile(filepath.Join(app, "Program.cs"), []byte(`Console.WriteLine("hello from " + System.Environment.Version);`), 0o644)
	rt, err := (&Dotnet{DataDir: dataDir}).Ensure(context.Background(), &contract.PlanRuntime{Name: "dotnet", Version: "10.0"},
		native.RuntimeOptions{Workdir: app, Log: func(l string) {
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
	run(contract.Step{Command: "dotnet", Args: []string{"restore", "Hello.csproj"}})
	run(contract.Step{Command: "dotnet", Args: []string{"publish", "Hello.csproj", "-c", "Release", "-o", ".selfhost/publish", "--no-restore"}})
	out := run(contract.Step{Command: "dotnet", Args: []string{".selfhost/publish/Hello.dll"}})
	if !strings.HasPrefix(out, "hello from 10.") {
		t.Fatal(out)
	}
	t.Log(runtime.GOOS, rt.Version, "→", out)
}
