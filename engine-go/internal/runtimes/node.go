// Package runtimes is the engine's managed language runtimes (10-toolchain): the version a plan
// asks for is downloaded from the official distribution, verified and kept under the data
// folder, so nothing depends on (or changes) the user's PATH. The same folders as the
// TypeScript engine, so either engine finds what the other installed.
package runtimes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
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

// NodeDist is the official Node.js distribution.
const NodeDist = "https://nodejs.org/dist"

const indexTTL = time.Hour

var exactVersion = regexp.MustCompile(`^\d+\.\d+\.\d+$`)

// NodeArchive is a Node build for one OS and architecture.
type NodeArchive struct {
	// File is its name in the release folder, Folder the top folder inside it, FilesKey the key
	// in index.json's `files` that says the build exists.
	File, Folder, FilesKey string
}

// ArchiveFor is the Node build for an OS and architecture (Go's names). Linux and macOS use
// .tar.gz (no xz needed).
func ArchiveFor(version, goos, goarch string) (NodeArchive, error) {
	arch := map[string]string{"amd64": "x64", "arm64": "arm64"}[goarch]
	if arch == "" {
		return NodeArchive{}, fmt.Errorf("Managed Node isn't available for the %s architecture", goarch)
	}
	v := strings.TrimPrefix(version, "v")
	switch goos {
	case "windows":
		return NodeArchive{"node-v" + v + "-win-" + arch + ".zip", "node-v" + v + "-win-" + arch, "win-" + arch + "-zip"}, nil
	case "darwin":
		return NodeArchive{"node-v" + v + "-darwin-" + arch + ".tar.gz", "node-v" + v + "-darwin-" + arch, "osx-" + arch + "-tar"}, nil
	case "linux":
		return NodeArchive{"node-v" + v + "-linux-" + arch + ".tar.gz", "node-v" + v + "-linux-" + arch, "linux-" + arch}, nil
	}
	return NodeArchive{}, fmt.Errorf("Managed Node isn't available on %s", goos)
}

// NodeRelease is one entry of index.json.
type NodeRelease struct {
	Version string   `json:"version"`
	Files   []string `json:"files"`
}

// VersionMatches reports whether version satisfies spec ("24", "24.11" or exact).
func VersionMatches(version, spec string) bool {
	wanted := strings.TrimPrefix(spec, "v")
	if exactVersion.MatchString(wanted) {
		return version == wanted
	}
	return version == wanted || strings.HasPrefix(version, wanted+".")
}

// IsSupportedLTS is the LTS lines (even majors from 22) an app that doesn't ask for a version
// may take.
func IsSupportedLTS(version string) bool {
	major, err := strconv.Atoi(strings.Split(strings.TrimPrefix(version, "v"), ".")[0])
	return err == nil && major >= 22 && major%2 == 0
}

// PickNodeRelease is the newest release matching spec with a build for filesKey (index.json
// lists newest first).
func PickNodeRelease(releases []NodeRelease, spec, filesKey string) string {
	for _, r := range releases {
		v := strings.TrimPrefix(r.Version, "v")
		if !VersionMatches(v, spec) {
			continue
		}
		for _, f := range r.Files {
			if f == filesKey {
				return v
			}
		}
	}
	return ""
}

var sha256Hex = regexp.MustCompile(`^(?i)[a-f0-9]{64}$`)

// ChecksumFor is a file's SHA-256 from a SHASUMS256.txt.
func ChecksumFor(shasums, file string) string {
	for _, line := range strings.Split(shasums, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && fields[1] == file && sha256Hex.MatchString(fields[0]) {
			return strings.ToLower(fields[0])
		}
	}
	return ""
}

// NodeLayout is where node and npm are in an installed (official) Node folder.
type NodeLayout struct{ BinDir, Node, NpmCli, NpxCli string }

func layoutOf(root, goos string) NodeLayout {
	modules := filepath.Join(root, "lib", "node_modules")
	l := NodeLayout{BinDir: filepath.Join(root, "bin"), Node: filepath.Join(root, "bin", "node")}
	if goos == "windows" {
		modules = filepath.Join(root, "node_modules")
		l.BinDir, l.Node = root, filepath.Join(root, "node.exe")
	}
	l.NpmCli = filepath.Join(modules, "npm", "bin", "npm-cli.js")
	l.NpxCli = filepath.Join(modules, "npm", "bin", "npx-cli.js")
	return l
}

func installed(dir string) bool {
	_, err := os.Stat(filepath.Join(dir, download.InstallMarker))
	return err == nil
}

// InstalledNodeVersions are the versions installed under dir, newest first.
func InstalledNodeVersions(dir string) []string {
	entries, _ := os.ReadDir(dir)
	var out []string
	for _, e := range entries {
		if exactVersion.MatchString(e.Name()) && installed(filepath.Join(dir, e.Name())) {
			out = append(out, e.Name())
		}
	}
	sort.Slice(out, func(i, j int) bool { return compareVersions(out[i], out[j]) > 0 })
	return out
}

func compareVersions(a, b string) int {
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := 0; i < 3; i++ {
		x, _ := strconv.Atoi(at(pa, i))
		y, _ := strconv.Atoi(at(pb, i))
		if x != y {
			return x - y
		}
	}
	return 0
}

func at(parts []string, i int) string {
	if i < len(parts) {
		return parts[i]
	}
	return "0"
}

// systemNodeRoot is the install folder of a Node on this computer, when npm is beside it; its npm
// then runs as a script with that node (on Windows npm is a .cmd that can't be run directly).
func systemNodeRoot(executable string) string {
	real, err := filepath.EvalSymlinks(executable)
	if err != nil {
		return ""
	}
	root := filepath.Dir(filepath.Dir(real))
	if runtime.GOOS == "windows" {
		root = filepath.Dir(real)
	}
	if _, err := os.Stat(layoutOf(root, runtime.GOOS).NpmCli); err != nil {
		return ""
	}
	return root
}

// Node is managed Node runtimes: <dataDir>/runtimes/node/<version>, and pnpm and yarn in
// <dataDir>/tools, installed with that Node's npm.
type Node struct {
	DataDir string
	// Mirror is the distribution (nodejs.org when empty), for air-gapped installs and tests.
	Mirror string
	Client *http.Client
	// System finds a Node on this computer for when the download is impossible ("" for none).
	System func() string
	// BaseEnv is what package manager installs run with.
	BaseEnv func() map[string]string

	mu       sync.Mutex
	index    []NodeRelease
	indexAt  time.Time
	installs singleflight
	tools    singleflight
}

func (n *Node) dir() string { return filepath.Join(n.DataDir, "runtimes", "node") }

func (n *Node) mirror() string {
	if n.Mirror == "" {
		return NodeDist
	}
	return strings.TrimRight(n.Mirror, "/")
}

func (n *Node) client() *http.Client {
	if n.Client == nil {
		return &http.Client{Timeout: 30 * time.Minute}
	}
	return n.Client
}

var packageManagerSpec = regexp.MustCompile(`^(pnpm|yarn|npm|bun)(?:@(.+))?$`)

// Ensure finds or installs the Node a plan asks for.
func (n *Node) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	flexible := spec.Flexible != nil && *spec.Flexible
	version, root, source, err := n.locate(ctx, spec.Version, flexible, opts.Log)
	if err != nil {
		return nil, err
	}
	var layout *NodeLayout
	if root != "" {
		l := layoutOf(root, runtime.GOOS)
		layout = &l
	}
	node := ""
	if source == "managed" && layout != nil {
		node = layout.Node
	} else if n.System != nil {
		node = n.System()
	}
	pinnedName, pinnedVersion := "", ""
	if m := packageManagerSpec.FindStringSubmatch(opts.PackageManager); m != nil {
		pinnedName, pinnedVersion = m[1], m[2]
	}
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch s.Command {
		case "node":
			return node, args, nil
		case "npm", "npx":
			if layout == nil {
				return s.Command, args, nil
			}
			cli := layout.NpmCli
			if s.Command == "npx" {
				cli = layout.NpxCli
			}
			return node, append([]string{cli}, args...), nil
		case "pnpm", "yarn":
			if layout == nil {
				return "", nil, fmt.Errorf("%s needs a managed Node runtime", s.Command)
			}
			v := ""
			if pinnedName == s.Command {
				v = pinnedVersion
			}
			script, err := n.packageManager(ctx, s.Command, v, node, layout.NpmCli, opts.Log)
			if err != nil {
				return "", nil, err
			}
			return node, append([]string{script}, args...), nil
		case "bun":
			return "", nil, errors.New("Bun isn't supported yet. Switch the app to npm or pnpm to run it here.")
		}
		return s.Command, args, nil
	}
	return native.NewRuntime("node", version, source, []string{filepath.Dir(node)}, resolve), nil
}

// locate finds or installs a Node matching spec, falling back to what's there offline.
func (n *Node) locate(ctx context.Context, spec string, flexible bool, log func(string)) (version, root, source string, err error) {
	var lookupErr error
	version, lookupErr = n.resolveVersion(ctx, spec)
	if lookupErr == nil {
		root, lookupErr = n.install(ctx, version, log)
		if lookupErr == nil {
			return version, root, "managed", nil
		}
	}
	// Offline (or the download failed): an installed match, then the Node on this computer. An
	// app that doesn't ask for a version takes any supported LTS rather than failing.
	fits := func(v string) bool { return VersionMatches(v, spec) || (flexible && IsSupportedLTS(v)) }
	for _, v := range InstalledNodeVersions(n.dir()) {
		if fits(v) {
			log("Using already installed Node " + v + " (couldn't check for a newer one)")
			return v, filepath.Join(n.dir(), v), "managed", nil
		}
	}
	reason := "not found"
	if lookupErr != nil {
		reason = lookupErr.Error()
	}
	if n.System != nil {
		if exe := n.System(); exe != "" {
			if v := nodeVersion(exe); v != "" && fits(v) {
				log(fmt.Sprintf("Couldn't get Node %s (%s), so using the Node already on this computer", spec, reason))
				return v, systemNodeRoot(exe), "system", nil
			}
		}
	}
	return "", "", "", fmt.Errorf("Node %s isn't available: %s", spec, reason)
}

func nodeVersion(exe string) string {
	out, err := exec.Command(exe, "--version").Output()
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(strings.TrimSpace(string(out)), "v")
}

func (n *Node) resolveVersion(ctx context.Context, spec string) (string, error) {
	if exactVersion.MatchString(spec) {
		return spec, nil
	}
	n.mu.Lock()
	releases, fresh := n.index, time.Since(n.indexAt) < indexTTL
	n.mu.Unlock()
	if releases == nil || !fresh {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, n.mirror()+"/index.json", nil)
		if err != nil {
			return "", err
		}
		res, err := n.client().Do(req)
		if err != nil {
			return "", err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return "", fmt.Errorf("Couldn't list Node releases (HTTP %d)", res.StatusCode)
		}
		if err := json.NewDecoder(res.Body).Decode(&releases); err != nil {
			return "", err
		}
		n.mu.Lock()
		n.index, n.indexAt = releases, time.Now()
		n.mu.Unlock()
	}
	archive, err := ArchiveFor("0.0.0", runtime.GOOS, runtime.GOARCH)
	if err != nil {
		return "", err
	}
	if v := PickNodeRelease(releases, spec, archive.FilesKey); v != "" {
		return v, nil
	}
	return "", fmt.Errorf("There's no Node %s release for this computer", spec)
}

// install downloads, verifies and unpacks a Node; one install per version at a time.
func (n *Node) install(ctx context.Context, version string, log func(string)) (string, error) {
	return n.installs.do(version, func() (string, error) {
		return InstallNode(ctx, n.client(), n.mirror(), n.dir(), version, runtime.GOOS, runtime.GOARCH, log)
	})
}

// InstallNode downloads an official Node build, checks it against the release's SHASUMS256.txt
// and unpacks it to <dir>/<version>. Idempotent.
func InstallNode(ctx context.Context, client *http.Client, mirror, dir, version, goos, goarch string, log func(string)) (string, error) {
	target := filepath.Join(dir, version)
	if installed(target) {
		return target, nil
	}
	archive, err := ArchiveFor(version, goos, goarch)
	if err != nil {
		return "", err
	}
	base := strings.TrimRight(mirror, "/") + "/v" + version
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	work, err := os.MkdirTemp(dir, ".download-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/SHASUMS256.txt", nil)
	if err != nil {
		return "", err
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	sums, err := readAll(res)
	if err != nil {
		return "", fmt.Errorf("Couldn't get Node %s checksums (%v)", version, err)
	}
	expected := ChecksumFor(sums, archive.File)
	if expected == "" {
		return "", fmt.Errorf("No checksum published for %s", archive.File)
	}
	file := filepath.Join(work, archive.File)
	what := "Node " + version
	if err := download.Verified(ctx, client, base+"/"+archive.File, expected, download.SHA256, file, what, log); err != nil {
		return "", err
	}
	log("Verified " + what + "; unpacking…")
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, file, unpacked, "Node"); err != nil {
		return "", err
	}
	folder := filepath.Join(unpacked, archive.Folder)
	if _, err := os.Stat(folder); err != nil {
		return "", fmt.Errorf("Unexpected Node archive layout (%s missing)", archive.Folder)
	}
	_ = os.RemoveAll(target)
	if err := os.Rename(folder, target); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(target, download.InstallMarker), []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0o644); err != nil {
		return "", err
	}
	log("Installed " + what)
	return target, nil
}

func readAll(res *http.Response) (string, error) {
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("HTTP %d", res.StatusCode)
	}
	var b strings.Builder
	if _, err := io.Copy(&b, res.Body); err != nil {
		return "", err
	}
	return b.String(), nil
}

// PackageFor is the npm package (and its script) providing a package manager version: Corepack
// isn't bundled from Node 25.
func PackageFor(name, version string) (spec, bin string) {
	if name == "pnpm" {
		if version == "" {
			version = "latest"
		}
		return "pnpm@" + version, "node_modules/pnpm/bin/pnpm.cjs"
	}
	major := 1.0
	if version != "" {
		if m, err := strconv.ParseFloat(strings.Split(version, ".")[0], 64); err == nil {
			major = m
		} else {
			major = 0 // as Number("x") is NaN: not 2 or more
		}
	}
	if major >= 2 {
		return "@yarnpkg/cli-dist@" + version, "node_modules/@yarnpkg/cli-dist/bin/yarn.js"
	}
	if version == "" {
		version = "1"
	}
	return "yarn@" + version, "node_modules/yarn/bin/yarn.js"
}

// packageManager installs pnpm or yarn into <dataDir>/tools/<name>/<version> with the runtime's
// own npm, never globally; the script to run with node.
func (n *Node) packageManager(ctx context.Context, name, version, node, npmCli string, log func(string)) (string, error) {
	key := name + "@" + version
	if version == "" {
		key = name + "@latest"
	}
	return n.tools.do(key, func() (string, error) {
		spec, bin := PackageFor(name, version)
		v := version
		if v == "" {
			v = "latest"
		}
		prefix := filepath.Join(n.DataDir, "tools", name, v)
		script := filepath.Join(append([]string{prefix}, strings.Split(bin, "/")...)...)
		if installed(prefix) && fileExists(script) {
			return script, nil
		}
		log("Installing " + spec + "…")
		if err := os.MkdirAll(prefix, 0o755); err != nil {
			return "", err
		}
		env := map[string]string{}
		if n.BaseEnv != nil {
			env = n.BaseEnv()
		}
		err := native.RunStep(ctx, node, []string{npmCli, "install", "--prefix", prefix, "--no-save", "--no-audit",
			"--no-fund", "--ignore-scripts", spec}, prefix, env, func(line, _ string) { log(line) })
		if err != nil {
			return "", err
		}
		if !fileExists(script) {
			return "", fmt.Errorf("%s installed without %s", spec, bin)
		}
		if err := os.WriteFile(filepath.Join(prefix, download.InstallMarker), []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0o644); err != nil {
			return "", err
		}
		return script, nil
	})
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// singleflight shares one run of work per key among concurrent callers.
type singleflight struct {
	mu      sync.Mutex
	pending map[string]*flight
}

type flight struct {
	done   chan struct{}
	result string
	err    error
}

func (s *singleflight) do(key string, work func() (string, error)) (string, error) {
	s.mu.Lock()
	if s.pending == nil {
		s.pending = map[string]*flight{}
	}
	if f, ok := s.pending[key]; ok {
		s.mu.Unlock()
		<-f.done
		return f.result, f.err
	}
	f := &flight{done: make(chan struct{})}
	s.pending[key] = f
	s.mu.Unlock()
	f.result, f.err = work()
	s.mu.Lock()
	delete(s.pending, key)
	s.mu.Unlock()
	close(f.done)
	return f.result, f.err
}
