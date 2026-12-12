package runtimes

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

func TestNodeReleases(t *testing.T) {
	releases := []NodeRelease{{"v25.1.0", []string{"linux-x64"}}, {"v24.11.1", []string{"win-x64-zip"}}, {"v24.11.0", []string{"linux-x64", "win-x64-zip"}}}
	if PickNodeRelease(releases, "24", "linux-x64") != "24.11.0" || PickNodeRelease(releases, "24", "win-x64-zip") != "24.11.1" ||
		PickNodeRelease(releases, "2", "linux-x64") != "" || PickNodeRelease(releases, "24.11.1", "linux-x64") != "" {
		t.Fatal("pick")
	}
	if !IsSupportedLTS("24.1.0") || IsSupportedLTS("23.0.0") || IsSupportedLTS("20.1.0") {
		t.Fatal("lts")
	}
	if a, _ := ArchiveFor("v24.1.0", "windows", "amd64"); a.File != "node-v24.1.0-win-x64.zip" || a.FilesKey != "win-x64-zip" {
		t.Fatal(a)
	}
	if _, err := ArchiveFor("24.1.0", "linux", "386"); err == nil {
		t.Fatal("386")
	}
	sums := strings.Repeat("a", 64) + "  node-v1.tar.gz\n" + strings.Repeat("B", 64) + "  other\n"
	if ChecksumFor(sums, "other") != strings.Repeat("b", 64) || ChecksumFor(sums, "x") != "" {
		t.Fatal("sums")
	}
	for in, want := range map[[2]string][2]string{
		{"pnpm", ""}: {"pnpm@latest", "node_modules/pnpm/bin/pnpm.cjs"}, {"yarn", ""}: {"yarn@1", "node_modules/yarn/bin/yarn.js"},
		{"yarn", "4.1.0"}:  {"@yarnpkg/cli-dist@4.1.0", "node_modules/@yarnpkg/cli-dist/bin/yarn.js"},
		{"yarn", "1.22.0"}: {"yarn@1.22.0", "node_modules/yarn/bin/yarn.js"},
	} {
		if spec, bin := PackageFor(in[0], in[1]); spec != want[0] || bin != want[1] {
			t.Error(in, spec, bin)
		}
	}
}

// nodeArchive is a minimal official-looking Node build for this computer.
func nodeArchive(t *testing.T, version string) (NodeArchive, []byte) {
	a, err := ArchiveFor(version, runtime.GOOS, runtime.GOARCH)
	if err != nil {
		t.Skip(err)
	}
	l := layoutOf(a.Folder, runtime.GOOS)
	files := map[string]string{filepath.ToSlash(l.Node): "#!/bin/sh\necho v" + version + "\n",
		filepath.ToSlash(l.NpmCli): "// npm", filepath.ToSlash(l.NpxCli): "// npx"}
	var buf bytes.Buffer
	if runtime.GOOS == "windows" {
		z := zip.NewWriter(&buf)
		for name, body := range files {
			w, _ := z.Create(name)
			_, _ = w.Write([]byte(body))
		}
		_ = z.Close()
	} else {
		gz := gzip.NewWriter(&buf)
		tw := tar.NewWriter(gz)
		for name, body := range files {
			_ = tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(body)), Typeflag: tar.TypeReg})
			_, _ = tw.Write([]byte(body))
		}
		_ = tw.Close()
		_ = gz.Close()
	}
	return a, buf.Bytes()
}

func TestManagedNode(t *testing.T) {
	archive, body := nodeArchive(t, "24.11.0")
	sum := sha256.Sum256(body)
	var down, corrupt atomic.Bool
	var downloads atomic.Int32
	mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if down.Load() {
			http.Error(w, "offline", http.StatusServiceUnavailable)
			return
		}
		switch r.URL.Path {
		case "/index.json":
			fmt.Fprintf(w, `[{"version":"v25.0.0","files":[%q]},{"version":"v24.11.0","files":[%q]},{"version":"v22.1.0","files":[]}]`,
				"none", archive.FilesKey)
		case "/v24.11.0/SHASUMS256.txt":
			fmt.Fprintf(w, "%s  %s\n", hex.EncodeToString(sum[:]), archive.File)
		case "/v24.11.0/" + archive.File:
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
	dataDir := t.TempDir()
	var logs []string
	log := func(l string) { logs = append(logs, l) }
	provider := &Node{DataDir: dataDir, Mirror: mirror.URL}
	opts := native.RuntimeOptions{PackageManager: "pnpm@9.1.0", Log: log}

	corrupt.Store(true)
	if _, err := provider.Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "24"}, opts); err == nil ||
		!strings.Contains(err.Error(), "checksum mismatch") {
		t.Fatal("a corrupted download must not install:", err)
	}
	corrupt.Store(false)
	rt, err := provider.Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "24"}, opts)
	if err != nil {
		t.Fatal(err, logs)
	}
	root := filepath.Join(dataDir, "runtimes", "node", "24.11.0")
	l := layoutOf(root, runtime.GOOS)
	if rt.Version != "24.11.0" || rt.Source != "managed" || rt.PathDirs[0] != l.BinDir {
		t.Fatal(rt)
	}
	if _, err := os.Stat(filepath.Join(root, download.InstallMarker)); err != nil {
		t.Fatal("no install marker")
	}
	if cmd, args, _ := rt.Resolve(contract.Step{Command: "npm", Args: []string{"ci"}}); cmd != l.Node || args[0] != l.NpmCli || args[1] != "ci" {
		t.Fatal(cmd, args)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "node", Args: []string{}}); cmd != l.Node {
		t.Fatal(cmd)
	}
	if _, _, err := rt.Resolve(contract.Step{Command: "bun"}); err == nil {
		t.Fatal("bun")
	}
	// pnpm at the plan's version, from tools/ (installed earlier, by either engine).
	prefix := filepath.Join(dataDir, "tools", "pnpm", "9.1.0")
	script := filepath.Join(prefix, "node_modules", "pnpm", "bin", "pnpm.cjs")
	_ = os.MkdirAll(filepath.Dir(script), 0o755)
	_ = os.WriteFile(script, []byte("//"), 0o644)
	_ = os.WriteFile(filepath.Join(prefix, download.InstallMarker), nil, 0o644)
	if cmd, args, err := rt.Resolve(contract.Step{Command: "pnpm", Args: []string{"build"}}); err != nil || cmd != l.Node || args[0] != script {
		t.Fatal(cmd, args, err)
	}

	// Installed once; offline, the installed match is used.
	if _, err := provider.Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "24.11.0"}, opts); err != nil || downloads.Load() != 2 {
		t.Fatal(err, downloads.Load())
	}
	down.Store(true)
	offline := &Node{DataDir: dataDir, Mirror: mirror.URL}
	logs = nil
	if rt, err := offline.Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "24"}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "24.11.0" ||
		!strings.Contains(strings.Join(logs, "\n"), "Using already installed Node 24.11.0") {
		t.Fatal(err, logs)
	}
	yes := true
	if _, err := offline.Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "26"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "Node 26 isn't available") {
		t.Fatal(err)
	}
	if rt, err := offline.Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "26", Flexible: &yes}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "24.11.0" {
		t.Fatal("a flexible request takes an installed LTS:", err)
	}
	// Unknown runtimes say so.
	if _, err := (Providers{"node": provider}).Ensure(context.Background(), &contract.PlanRuntime{Name: "cobol"}, opts); err == nil {
		t.Fatal("cobol")
	}
}
