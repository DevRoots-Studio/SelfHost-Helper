package runtimes

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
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
	// RustupDist is rustup's own distribution; archive/<version>/<target>/rustup-init stays for every release.
	RustupDist = "https://static.rust-lang.org/rustup"
	// RustupVersion pins rustup-init (ADR-0045).
	RustupVersion = "1.29.3"
)

// RustupSHA256 are the digests the archive publishes beside each rustup-init.
var RustupSHA256 = map[string]string{
	"x86_64-unknown-linux-gnu":  "b1c8cb14e30889e7e2999e6b69e62d9e9b9ffc0f4df8180564d306d9680e6c55",
	"aarch64-unknown-linux-gnu": "9f608c142e0e38a78957d0661ba1dfaf0b6fb37184cfaa4b9a0aa57af6184282",
	"x86_64-apple-darwin":       "bc107f1fb0228de7fa32413c89c1b305cea9cd256e94b01150cd054128145429",
	"aarch64-apple-darwin":      "63752a1919a3a4793173ec70f8f212621a7ce38ba6a246095984482f4de20f9f",
	"x86_64-pc-windows-msvc":    "38027d51d69a5d05493627a0634dbea52d6cd793c8f072d2373d3f4163eec7db",
	"aarch64-pc-windows-msvc":   "407e0d72f81d26a01f9d032b8317908cbb2917ba22765474b682b41390792ad9",
}

var rustTargets = map[string]string{
	"linux-amd64": "x86_64-unknown-linux-gnu", "linux-arm64": "aarch64-unknown-linux-gnu",
	"darwin-amd64": "x86_64-apple-darwin", "darwin-arm64": "aarch64-apple-darwin",
	"windows-amd64": "x86_64-pc-windows-msvc", "windows-arm64": "aarch64-pc-windows-msvc",
}

// RustTarget is the host triple rustup is built for on goos/goarch.
func RustTarget(goos, goarch string) (string, error) {
	if t := rustTargets[goos+"-"+goarch]; t != "" {
		return t, nil
	}
	return "", fmt.Errorf("Rust apps aren't supported on %s %s yet", goos, goarch)
}

var (
	rustChannelText = regexp.MustCompile(`^(?:stable|beta|nightly|\d+\.\d+(?:\.\d+)?)(?:-\d{4}-\d{2}-\d{2})?$`)
	rustcVersion    = regexp.MustCompile(`rustc (\d+\.\d+\.\d+\S*)`)
	cargoVersion    = regexp.MustCompile(`cargo (\d+\.\d+\.\d+)`)
)

// IsRustChannel: stable, beta, nightly, 1.82, 1.82.0, optionally dated. Anything else isn't installed.
func IsRustChannel(channel string) bool { return rustChannelText.MatchString(channel) }

// DownloadRustupInit downloads rustup-init for a target and checks it. Idempotent.
func DownloadRustupInit(ctx context.Context, client *http.Client, dir, dist, version, target, sha256 string, log func(string)) (string, error) {
	name := "rustup-init"
	if strings.Contains(target, "windows") {
		name += ".exe"
	}
	folder := filepath.Join(dir, version)
	file := filepath.Join(folder, name)
	if installed(folder) {
		return file, nil
	}
	if err := os.MkdirAll(folder, 0o755); err != nil {
		return "", err
	}
	url := strings.TrimRight(dist, "/") + "/archive/" + version + "/" + target + "/" + name
	if err := download.Verified(ctx, client, url, sha256, download.SHA256, file, "rustup "+version, log); err != nil {
		return "", err
	}
	if !strings.Contains(target, "windows") {
		_ = os.Chmod(file, 0o755)
	}
	return file, stamp(folder)
}

// Rust is managed Rust (ADR-0045): a pinned rustup-init is downloaded and checked, and installs
// rustup and the app's toolchain (minimal profile) under the data folder; rustup checks each
// toolchain against its signed channel manifest. The registry and git caches stay there too,
// and the user's own rustup and cargo setup is left alone.
type Rust struct {
	DataDir string
	Dist    string // static.rust-lang.org when empty
	Client  *http.Client
	// Run runs rustup-init, rustup and cargo (tests replace it).
	Run     Runner
	BaseEnv func() map[string]string

	mu         sync.Mutex
	rustup     string
	setup      singleflight
	toolchains singleflight
}

func (r *Rust) homes() (rustup, cargo string) {
	root := filepath.Join(r.DataDir, "runtimes", "rust")
	return filepath.Join(root, "rustup"), filepath.Join(root, "cargo")
}

func (r *Rust) rustEnv() map[string]string {
	rustup, cargo := r.homes()
	// Only the toolchain the plan asks for; never another one behind our back.
	return map[string]string{"RUSTUP_HOME": rustup, "CARGO_HOME": cargo, "RUSTUP_AUTO_INSTALL": "0"}
}

func (r *Rust) env(extra map[string]string) []string {
	all := r.rustEnv()
	for k, v := range extra {
		all[k] = v
	}
	return mapEnv(r.BaseEnv, all)
}

func (r *Rust) run(ctx context.Context, file string, args []string, env []string) (string, error) {
	if r.Run != nil {
		return r.Run(ctx, file, args, env)
	}
	return runUV(ctx, file, args, env)
}

// Ensure installs rustup and the plan's toolchain, or falls back to the computer's cargo.
func (r *Rust) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	channel := "stable"
	if IsRustChannel(spec.Version) {
		channel = spec.Version
	}
	version, err := func() (string, error) {
		rustup, err := r.ensureRustup(ctx, opts.Log)
		if err != nil {
			return "", err
		}
		return r.toolchains.do(channel, func() (string, error) { return r.toolchain(ctx, rustup, channel, opts.Log) })
	}()
	appBinary := func(s contract.Step) (string, bool) {
		// The app's own build (./.selfhost/target/release/app): .exe on Windows.
		if !pathSeparator.MatchString(s.Command) || opts.Workdir == "" {
			return "", false
		}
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
		return base, true
	}
	if err == nil {
		_, cargoHome := r.homes()
		rt := native.NewRuntime("rust", version, "managed", []string{filepath.Join(cargoHome, "bin")}, func(s contract.Step) (string, []string, error) {
			args := append([]string{}, s.Args...)
			switch s.Command {
			case "cargo", "rustc", "rustup", "rustfmt":
				return filepath.Join(cargoHome, "bin", exeName(s.Command)), args, nil
			}
			if bin, ok := appBinary(s); ok {
				return bin, args, nil
			}
			return s.Command, args, nil
		})
		rt.Env = r.rustEnv()
		rt.Env["RUSTUP_TOOLCHAIN"] = channel
		return rt, nil
	}
	reason := err.Error()
	// The computer's own cargo, when rustup couldn't be had (offline, a locked-down machine).
	if out, err := r.run(ctx, "cargo", []string{"--version"}, mapEnv(r.BaseEnv, nil)); err == nil {
		if m := cargoVersion.FindStringSubmatch(out); m != nil {
			opts.Log("Using the Rust " + m[1] + " already on this computer (" + reason + ")")
			rt := native.NewRuntime("rust", m[1], "system", []string{}, func(s contract.Step) (string, []string, error) {
				if bin, ok := appBinary(s); ok {
					return bin, append([]string{}, s.Args...), nil
				}
				return s.Command, append([]string{}, s.Args...), nil
			})
			rt.Env = map[string]string{}
			return rt, nil
		}
	}
	return nil, fmt.Errorf("Rust %s isn't available: %s. Run the app in Docker, or install Rust (rustup.rs) on this computer.", channel, reason)
}

func (r *Rust) ensureRustup(ctx context.Context, log func(string)) (string, error) {
	r.mu.Lock()
	known := r.rustup
	r.mu.Unlock()
	if known != "" {
		return known, nil
	}
	rustup, err := r.setup.do("rustup", func() (string, error) {
		_, cargoHome := r.homes()
		rustup := filepath.Join(cargoHome, "bin", exeName("rustup"))
		if fileExists(rustup) {
			return rustup, nil
		}
		target, err := RustTarget(runtime.GOOS, runtime.GOARCH)
		if err != nil {
			return "", err
		}
		sha256 := RustupSHA256[target]
		if sha256 == "" {
			return "", fmt.Errorf("No rustup for %s", target)
		}
		client := r.Client
		if client == nil {
			client = &http.Client{Timeout: 30 * time.Minute}
		}
		dist := r.Dist
		if dist == "" {
			dist = RustupDist
		}
		init, err := DownloadRustupInit(ctx, client, filepath.Join(r.DataDir, "tools", "rustup"), dist, RustupVersion, target, sha256, log)
		if err != nil {
			return "", err
		}
		log("Setting up rustup…")
		if _, err := r.run(ctx, init, []string{"-y", "-q", "--no-modify-path", "--profile", "minimal", "--default-toolchain", "none"},
			r.env(map[string]string{"RUSTUP_INIT_SKIP_PATH_CHECK": "yes"})); err != nil {
			return "", err
		}
		if !fileExists(rustup) {
			return "", errors.New("rustup-init didn't install rustup")
		}
		return rustup, nil
	})
	if err != nil {
		return "", err
	}
	r.mu.Lock()
	r.rustup = rustup
	r.mu.Unlock()
	return rustup, nil
}

// toolchain installs a channel when it isn't yet (no update when it is); returns rustc's version.
func (r *Rust) toolchain(ctx context.Context, rustup, channel string, log func(string)) (string, error) {
	env := r.env(nil)
	list, err := r.run(ctx, rustup, []string{"toolchain", "list"}, env)
	if err != nil {
		return "", err
	}
	present := false
	for _, l := range newlines.Split(list, -1) {
		present = present || strings.HasPrefix(strings.TrimSpace(l), channel+"-")
	}
	if !present {
		log("Getting Rust " + channel + "…")
		if _, err := r.run(ctx, rustup, []string{"toolchain", "install", channel, "--profile", "minimal", "--no-self-update"}, env); err != nil {
			return "", err
		}
	}
	out, err := r.run(ctx, rustup, []string{"run", channel, "rustc", "--version"}, env)
	if err != nil {
		return "", err
	}
	m := rustcVersion.FindStringSubmatch(out)
	if m == nil {
		return "", fmt.Errorf("rustc didn't say its version (%s)", strings.TrimSpace(out))
	}
	return m[1], nil
}
