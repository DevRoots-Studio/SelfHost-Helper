package runtimes

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

const (
	// UVVersion is the uv release Python is managed with (ADR-0037).
	UVVersion = "0.12.24"
	// UVReleases is where uv is downloaded from.
	UVReleases = "https://github.com/astral-sh/uv/releases/download"
)

// UVAsset is the uv release asset for an OS and architecture (Go's names).
func UVAsset(goos, goarch string) (string, error) {
	cpu := map[string]string{"amd64": "x86_64", "arm64": "aarch64"}[goarch]
	osName := map[string]string{"linux": "unknown-linux-gnu", "darwin": "apple-darwin", "windows": "pc-windows-msvc"}[goos]
	if cpu == "" || osName == "" {
		return "", fmt.Errorf("Python apps aren't supported on %s %s yet", goos, goarch)
	}
	ext := "tar.gz"
	if goos == "windows" {
		ext = "zip"
	}
	return "uv-" + cpu + "-" + osName + "." + ext, nil
}

func exeName(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

// findFile finds a file by name anywhere under dir (archives nest it in a folder, or not).
func findFile(dir, name string) string {
	entries, _ := os.ReadDir(dir)
	for _, e := range entries {
		full := filepath.Join(dir, e.Name())
		if e.Type().IsRegular() && e.Name() == name {
			return full
		}
		if e.IsDir() {
			if found := findFile(full, name); found != "" {
				return found
			}
		}
	}
	return ""
}

var leadingSHA256 = regexp.MustCompile(`^(?i)([a-f0-9]{64})\b`)

// InstallUV downloads uv from its release, checks it against the published .sha256 and keeps it
// at <dir>/<version>/uv. Idempotent.
func InstallUV(ctx context.Context, client *http.Client, mirror, dir, version string, log func(string)) (string, error) {
	target := filepath.Join(dir, version)
	exe := filepath.Join(target, exeName("uv"))
	if installed(target) && fileExists(exe) {
		return exe, nil
	}
	asset, err := UVAsset(runtime.GOOS, runtime.GOARCH)
	if err != nil {
		return "", err
	}
	if mirror == "" {
		mirror = UVReleases
	}
	base := strings.TrimRight(mirror, "/") + "/" + version
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	work, err := os.MkdirTemp(dir, ".download-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+"/"+asset+".sha256", nil)
	if err != nil {
		return "", err
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	sums, err := readAll(res)
	if err != nil {
		return "", fmt.Errorf("Couldn't get uv %s checksums (%v)", version, err)
	}
	m := leadingSHA256.FindStringSubmatch(strings.TrimSpace(sums))
	if m == nil {
		return "", fmt.Errorf("No checksum published for %s", asset)
	}
	file := filepath.Join(work, asset)
	if err := download.Verified(ctx, client, base+"/"+asset, m[1], download.SHA256, file, "uv "+version, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, file, unpacked, "uv"); err != nil {
		return "", err
	}
	found := findFile(unpacked, filepath.Base(exe))
	if found == "" {
		return "", fmt.Errorf("Unexpected uv archive layout (%s missing)", filepath.Base(exe))
	}
	_ = os.RemoveAll(target)
	if err := os.MkdirAll(target, 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(found, exe); err != nil {
		return "", err
	}
	if runtime.GOOS != "windows" {
		_ = os.Chmod(exe, 0o755)
	}
	if err := os.WriteFile(filepath.Join(target, download.InstallMarker), []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0o644); err != nil {
		return "", err
	}
	log("Installed uv " + version)
	return exe, nil
}

var makesVenv = map[string]bool{"venv": true, "sync": true, "run": true}

// WithInterpreter gives commands that create the app's .venv the managed interpreter
// (`uv venv` → `uv venv --python <it>`); `uv pip` must keep finding the .venv.
func WithInterpreter(args []string, interpreter string) []string {
	if len(args) == 0 || !makesVenv[args[0]] {
		return append([]string{}, args...)
	}
	for _, a := range args[1:] {
		if a == "--python" || a == "-p" || strings.HasPrefix(a, "--python=") {
			return append([]string{}, args...)
		}
	}
	return append([]string{args[0], "--python", interpreter}, args[1:]...)
}

// VenvBin is .venv/bin (.venv\Scripts on Windows) inside an app folder.
func VenvBin(workdir string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(workdir, ".venv", "Scripts")
	}
	return filepath.Join(workdir, ".venv", "bin")
}

// Runner runs a program (uv, rustup …) and returns what it printed, or its own message when it fails.
type Runner func(ctx context.Context, program string, args []string, env []string) (string, error)

func runUV(ctx context.Context, uv string, args []string, env []string) (string, error) {
	cmd := exec.CommandContext(ctx, uv, args...)
	cmd.Env = env
	hideWindow(cmd)
	var stdout, stderr strings.Builder
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		detail := stderr.String()
		if strings.TrimSpace(detail) == "" {
			detail = stdout.String()
		}
		if strings.TrimSpace(detail) == "" {
			detail = err.Error()
		}
		lines := regexp.MustCompile(`\r?\n`).Split(strings.TrimSpace(detail), -1)
		if len(lines) > 3 {
			lines = lines[len(lines)-3:]
		}
		return "", errors.New(strings.Join(lines, " "))
	}
	return stdout.String(), nil
}

// Python is managed Python (ADR-0037): uv is downloaded and verified, and installs the Python a
// plan asks for under the data folder. Each app gets its own .venv in its folder; nothing is put
// on (or taken from) the user's PATH.
type Python struct {
	DataDir string
	// UVMirror is where uv is downloaded from (GitHub when empty).
	UVMirror string
	Client   *http.Client
	// Run runs uv (tests replace it).
	Run Runner
	// BaseEnv is what uv runs with (PATH, proxies …).
	BaseEnv func() map[string]string

	mu           sync.Mutex
	uv           string
	uvFlight     singleflight
	interpreters singleflight
}

func (p *Python) uvEnv() map[string]string {
	return map[string]string{
		"UV_PYTHON_INSTALL_DIR": filepath.Join(p.DataDir, "runtimes", "python"),
		"UV_PYTHON_BIN_DIR":     filepath.Join(p.DataDir, "runtimes", "python", "bin"),
		"UV_CACHE_DIR":          filepath.Join(p.DataDir, "cache", "uv"),
		"UV_TOOL_DIR":           filepath.Join(p.DataDir, "tools", "uv-tools"),
		"UV_NO_PROGRESS":        "1",
		"UV_NO_CONFIG":          "1",
	}
}

func (p *Python) env(extra map[string]string) []string {
	all := map[string]string{}
	if p.BaseEnv != nil {
		for k, v := range p.BaseEnv() {
			all[k] = v
		}
	} else {
		for _, kv := range os.Environ() {
			if k, v, ok := strings.Cut(kv, "="); ok {
				all[k] = v
			}
		}
	}
	for _, m := range []map[string]string{p.uvEnv(), extra} {
		for k, v := range m {
			all[k] = v
		}
	}
	out := make([]string, 0, len(all))
	for k, v := range all {
		out = append(out, k+"="+v)
	}
	return out
}

func (p *Python) run(ctx context.Context, uv string, args []string, env []string) (string, error) {
	if p.Run != nil {
		return p.Run(ctx, uv, args, env)
	}
	return runUV(ctx, uv, args, env)
}

// Ensure gets uv and the Python a plan asks for.
func (p *Python) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	uv, err := p.ensureUV(ctx, opts.Log)
	if err != nil {
		return nil, err
	}
	flexible := spec.Flexible != nil && *spec.Flexible
	key := spec.Version
	if flexible {
		key += "~"
	}
	var found interpreter
	if _, err := p.interpreters.do(key, func() (string, error) {
		var err error
		found, err = p.locate(ctx, uv, spec.Version, flexible, opts.Log)
		return "", err
	}); err != nil {
		return nil, err
	}
	if found.executable == "" { // shared with a concurrent lookup: ask again (now installed)
		if found, err = p.locate(ctx, uv, spec.Version, flexible, opts.Log); err != nil {
			return nil, err
		}
	}
	bin := ""
	if opts.Workdir != "" {
		bin = VenvBin(opts.Workdir)
	}
	inVenv := func(name string) string {
		if bin == "" {
			return ""
		}
		if c := filepath.Join(bin, exeName(name)); fileExists(c) {
			return c
		}
		return ""
	}
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch s.Command {
		case "uv":
			return uv, WithInterpreter(args, found.executable), nil
		case "pip", "pip3":
			// A uv virtual environment has no pip; uv's pip interface does the same job.
			return uv, append([]string{"pip"}, args...), nil
		case "python", "python3":
			if c := inVenv("python"); c != "" {
				return c, args, nil
			}
			return found.executable, args, nil
		}
		if c := inVenv(s.Command); c != "" {
			return c, args, nil
		}
		return s.Command, args, nil
	}
	var dirs []string
	if bin != "" {
		dirs = append(dirs, bin)
	}
	rt := native.NewRuntime("python", found.version, found.source, append(dirs, filepath.Dir(uv)), resolve)
	rt.Env = p.uvEnv()
	// Never download another Python behind our back; logs show as they're printed.
	rt.Env["UV_PYTHON_DOWNLOADS"] = "never"
	rt.Env["PYTHONUNBUFFERED"] = "1"
	if opts.Workdir != "" {
		rt.Env["VIRTUAL_ENV"] = filepath.Join(opts.Workdir, ".venv")
	}
	return rt, nil
}

func (p *Python) ensureUV(ctx context.Context, log func(string)) (string, error) {
	p.mu.Lock()
	known := p.uv
	p.mu.Unlock()
	if known != "" {
		return known, nil
	}
	uv, err := p.uvFlight.do("uv", func() (string, error) {
		client := p.Client
		if client == nil {
			client = &http.Client{Timeout: 30 * time.Minute}
		}
		return InstallUV(ctx, client, p.UVMirror, filepath.Join(p.DataDir, "tools", "uv"), UVVersion, log)
	})
	if err != nil {
		return "", fmt.Errorf("Couldn't get uv, which runs Python apps: %w", err)
	}
	p.mu.Lock()
	p.uv = uv
	p.mu.Unlock()
	return uv, nil
}

type interpreter struct{ executable, version, source string }

var startsWithVersion = regexp.MustCompile(`^\d+\.\d+\.\d+`)

func lastLine(s string) string {
	lines := regexp.MustCompile(`\r?\n`).Split(strings.TrimSpace(s), -1)
	return strings.TrimSpace(lines[len(lines)-1])
}

func (p *Python) find(ctx context.Context, uv, request string, managed bool) (interpreter, error) {
	args := []string{"python", "find"}
	if request != "" {
		args = append(args, request)
	}
	if managed {
		args = append(args, "--managed-python")
	} else {
		args = append(args, "--no-managed-python")
	}
	env := p.env(map[string]string{"UV_PYTHON_DOWNLOADS": "never"})
	out, err := p.run(ctx, uv, append(append([]string{}, args...), "--show-version"), env)
	if err != nil {
		return interpreter{}, err
	}
	version := lastLine(out)
	exeOut, err := p.run(ctx, uv, args, env)
	if err != nil {
		return interpreter{}, err
	}
	executable := lastLine(exeOut)
	if executable == "" || !startsWithVersion.MatchString(version) {
		return interpreter{}, errors.New("uv found no Python")
	}
	return interpreter{executable: executable, version: version}, nil
}

func (p *Python) locate(ctx context.Context, uv, version string, flexible bool, log func(string)) (interpreter, error) {
	// Already installed: no download, and nothing to say.
	if found, err := p.find(ctx, uv, version, true); err == nil {
		found.source = "managed"
		return found, nil
	}
	log("Getting Python " + version + "…")
	args := []string{"python", "install", version, "--no-bin"}
	if runtime.GOOS == "windows" {
		args = append(args, "--no-registry")
	}
	_, installErr := p.run(ctx, uv, args, p.env(nil))
	if found, err := p.find(ctx, uv, version, true); err == nil {
		found.source = "managed"
		return found, nil
	}
	if flexible {
		if found, err := p.find(ctx, uv, "", true); err == nil {
			log("Using already installed Python " + found.version + " (couldn't get " + version + ")")
			found.source = "managed"
			return found, nil
		}
	}
	request := version
	if flexible {
		request = ""
	}
	if found, err := p.find(ctx, uv, request, false); err == nil {
		log("Couldn't get Python " + version + ", so using the Python already on this computer")
		found.source = "system"
		return found, nil
	}
	reason := "not found"
	if installErr != nil {
		reason = installErr.Error()
	}
	return interpreter{}, fmt.Errorf("Python %s isn't available: %s", version, reason)
}
