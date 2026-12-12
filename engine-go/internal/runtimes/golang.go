package runtimes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// GoDist is the official Go downloads; `?mode=json` lists current releases with their SHA-256.
const GoDist = "https://go.dev/dl"

// GoReleaseFile is one download of a Go release.
type GoReleaseFile struct {
	Filename string `json:"filename"`
	OS       string `json:"os"`
	Arch     string `json:"arch"`
	Version  string `json:"version"`
	SHA256   string `json:"sha256"`
	Kind     string `json:"kind"`
}

// GoRelease is one release in go.dev's list.
type GoRelease struct {
	Version string          `json:"version"`
	Stable  bool            `json:"stable"`
	Files   []GoReleaseFile `json:"files"`
}

var goVersionText = regexp.MustCompile(`^(?:go)?(\d+)(?:\.(\d+))?(?:\.(\d+))?`)

func goParts(v string) ([3]int, bool) {
	m := goVersionText.FindStringSubmatch(strings.TrimSpace(v))
	if m == nil {
		return [3]int{}, false
	}
	var out [3]int
	for i := range out {
		out[i], _ = strconv.Atoi(m[i+1])
	}
	return out, true
}

// CompareGo orders Go versions ("go1.22.3", "1.22").
func CompareGo(a, b string) int {
	pa, _ := goParts(a)
	pb, _ := goParts(b)
	for i := range pa {
		if pa[i] != pb[i] {
			return pa[i] - pb[i]
		}
	}
	return 0
}

// PickGoRelease is the newest stable release meeting minimum, with its archive for goos/goarch.
func PickGoRelease(releases []GoRelease, minimum, goos, goarch string) (string, *GoReleaseFile, error) {
	if (goos != "linux" && goos != "darwin" && goos != "windows") || (goarch != "amd64" && goarch != "arm64") {
		return "", nil, fmt.Errorf("Go apps aren't supported on %s %s yet", goos, goarch)
	}
	var candidates []GoRelease
	for _, r := range releases {
		if r.Stable && CompareGo(r.Version, minimum) >= 0 {
			candidates = append(candidates, r)
		}
	}
	sort.SliceStable(candidates, func(i, j int) bool { return CompareGo(candidates[i].Version, candidates[j].Version) > 0 })
	for _, r := range candidates {
		for i, f := range r.Files {
			if f.OS == goos && f.Arch == goarch && f.Kind == "archive" {
				return strings.TrimPrefix(r.Version, "go"), &r.Files[i], nil
			}
		}
	}
	return "", nil, nil
}

func goExecutable(root string) string { return filepath.Join(root, "bin", exeName("go")) }

// InstalledGoVersions are complete installs under dir, newest first.
func InstalledGoVersions(dir string) []string {
	entries, _ := os.ReadDir(dir)
	var out []string
	for _, e := range entries {
		if _, ok := goParts(e.Name()); ok && installed(filepath.Join(dir, e.Name())) {
			out = append(out, e.Name())
		}
	}
	sort.Slice(out, func(i, j int) bool { return CompareGo(out[i], out[j]) > 0 })
	return out
}

// InstallGo downloads a Go release, checks it against go.dev's published SHA-256, and keeps it
// at <dir>/<version>. Idempotent.
func InstallGo(ctx context.Context, client *http.Client, mirror, dir, version string, file GoReleaseFile, log func(string)) (string, error) {
	target := filepath.Join(dir, version)
	if installed(target) {
		return target, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	work, err := os.MkdirTemp(dir, ".download-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	archive := filepath.Join(work, file.Filename)
	what := "Go " + version
	if err := download.Verified(ctx, client, strings.TrimRight(mirror, "/")+"/"+file.Filename, file.SHA256, download.SHA256, archive, what, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, archive, unpacked, what); err != nil {
		return "", err
	}
	root := filepath.Join(unpacked, "go")
	if _, err := os.Stat(filepath.Join(root, "bin")); err != nil {
		return "", errors.New("Unexpected Go archive layout (go/bin missing)")
	}
	_ = os.RemoveAll(target)
	if err := os.Rename(root, target); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(target, download.InstallMarker), []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0o644); err != nil {
		return "", err
	}
	log("Installed " + what)
	return target, nil
}

// Golang is managed Go (ADR-0038): the newest stable Go meeting the app's go.mod is downloaded
// from go.dev, checked against go.dev's SHA-256, and kept under the data folder with the module
// and build caches. Go never switches toolchains by itself (GOTOOLCHAIN=local), and the user's
// own `go env` settings are left out.
type Golang struct {
	DataDir string
	Mirror  string // go.dev/dl when empty
	Client  *http.Client
	// SystemGo reports a `go` on the PATH (tests replace it).
	SystemGo func(env []string) (executable, version string, ok bool)
	BaseEnv  func() map[string]string

	mu       sync.Mutex
	index    []GoRelease
	indexAt  time.Time
	installs singleflight
}

func (g *Golang) dir() string { return filepath.Join(g.DataDir, "runtimes", "go") }

func (g *Golang) mirror() string {
	if g.Mirror == "" {
		return GoDist
	}
	return strings.TrimRight(g.Mirror, "/")
}

func (g *Golang) goEnv() map[string]string {
	cache := filepath.Join(g.DataDir, "cache", "go")
	return map[string]string{
		"GOTOOLCHAIN": "local",
		"GOENV":       "off",
		"GOPATH":      filepath.Join(cache, "path"),
		"GOMODCACHE":  filepath.Join(cache, "mod"),
		"GOCACHE":     filepath.Join(cache, "build"),
		// Module files can be deleted with the rest of the data folder.
		"GOFLAGS": "-modcacherw",
	}
}

var pathSeparator = regexp.MustCompile(`[\\/]`)

// Ensure finds or installs a Go that builds the app.
func (g *Golang) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	minimum := "1"
	if _, ok := goParts(spec.Version); ok {
		minimum = spec.Version
	}
	root, executable, version, source, err := g.locate(ctx, minimum, opts.Log)
	if err != nil {
		return nil, err
	}
	env := g.goEnv()
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch {
		case s.Command == "go":
			return executable, args, nil
		case s.Command == "gofmt" && root != "":
			return filepath.Join(root, "bin", exeName("gofmt")), args, nil
		case pathSeparator.MatchString(s.Command) && opts.Workdir != "":
			// The app's own build (./.selfhost/bin/app): a path in its folder, .exe on Windows.
			cwd := "."
			if s.Cwd != nil {
				cwd = *s.Cwd
			}
			base := filepath.Join(opts.Workdir, cwd, filepath.FromSlash(s.Command))
			if filepath.IsAbs(s.Command) {
				base = s.Command
			}
			if !fileExists(base) {
				base = exeName(base)
			}
			return base, args, nil
		}
		return s.Command, args, nil
	}
	rt := native.NewRuntime("go", version, source, []string{filepath.Dir(executable), filepath.Join(env["GOPATH"], "bin")}, resolve)
	rt.Env = env
	return rt, nil
}

func (g *Golang) releases(ctx context.Context) ([]GoRelease, error) {
	g.mu.Lock()
	if g.index != nil && time.Since(g.indexAt) < indexTTL {
		defer g.mu.Unlock()
		return g.index, nil
	}
	g.mu.Unlock()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.mirror()+"/?mode=json", nil)
	if err != nil {
		return nil, err
	}
	res, err := g.client().Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("Couldn't get the list of Go releases (HTTP %d)", res.StatusCode)
	}
	var releases []GoRelease
	if err := json.NewDecoder(res.Body).Decode(&releases); err != nil {
		return nil, err
	}
	g.mu.Lock()
	g.index, g.indexAt = releases, time.Now()
	g.mu.Unlock()
	return releases, nil
}

func (g *Golang) client() *http.Client {
	if g.Client == nil {
		return &http.Client{Timeout: 30 * time.Minute}
	}
	return g.Client
}

func (g *Golang) locate(ctx context.Context, minimum string, log func(string)) (root, executable, version, source string, err error) {
	managed := func(v string) (string, string, string, string, error) {
		r := filepath.Join(g.dir(), v)
		return r, goExecutable(r), v, "managed", nil
	}
	reason := func() error {
		releases, err := g.releases(ctx)
		if err != nil {
			return err
		}
		picked, file, err := PickGoRelease(releases, minimum, runtime.GOOS, runtime.GOARCH)
		if err != nil {
			return err
		}
		if file == nil {
			return fmt.Errorf("no released Go meets %s yet", minimum)
		}
		already := false
		for _, v := range InstalledGoVersions(g.dir()) {
			already = already || v == picked
		}
		if !already {
			log("Getting Go " + picked + "…")
		}
		if _, err := g.installs.do(picked, func() (string, error) {
			return InstallGo(ctx, g.client(), g.mirror(), g.dir(), picked, *file, log)
		}); err != nil {
			return err
		}
		version = picked
		return nil
	}()
	if reason == nil {
		return managed(version)
	}
	// Offline, or go.dev is unreachable: an installed Go new enough, then the computer's.
	for _, v := range InstalledGoVersions(g.dir()) {
		if CompareGo(v, minimum) >= 0 {
			log(fmt.Sprintf("Using already installed Go %s (%s)", v, reason))
			return managed(v)
		}
	}
	env := mapEnv(g.BaseEnv, g.goEnv())
	find := g.SystemGo
	if find == nil {
		find = findSystemGo
	}
	if exe, v, ok := find(env); ok && CompareGo(v, minimum) >= 0 {
		log(fmt.Sprintf("Couldn't get Go (%s), so using the Go already on this computer (%s)", reason, v))
		return "", exe, v, "system", nil
	}
	return "", "", "", "", fmt.Errorf("Go %s or newer isn't available: %s", minimum, reason)
}

func findSystemGo(env []string) (string, string, bool) {
	cmd := exec.Command("go", "env", "GOROOT", "GOVERSION")
	cmd.Env = env
	hideWindow(cmd)
	out, err := cmd.Output()
	lines := regexp.MustCompile(`\r?\n`).Split(strings.TrimSpace(string(out)), -1)
	if err != nil || len(lines) < 2 || lines[0] == "" || !strings.HasPrefix(lines[1], "go") {
		return "", "", false
	}
	return goExecutable(strings.TrimSpace(lines[0])), strings.TrimSpace(lines[1])[2:], true
}

// mapEnv is a base environment (this process's when nil) with extra settings, as a list.
func mapEnv(base func() map[string]string, extra map[string]string) []string {
	all := map[string]string{}
	if base != nil {
		for k, v := range base() {
			all[k] = v
		}
	} else {
		for _, kv := range os.Environ() {
			if k, v, ok := strings.Cut(kv, "="); ok {
				all[k] = v
			}
		}
	}
	for k, v := range extra {
		all[k] = v
	}
	out := make([]string, 0, len(all))
	for k, v := range all {
		out = append(out, k+"="+v)
	}
	return out
}
