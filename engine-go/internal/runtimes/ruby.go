package runtimes

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// RubyDist is where the builds below are published; a mirror keeps the same paths.
const RubyDist = "https://github.com"

// RubyBuild is one pinned Ruby download.
type RubyBuild struct {
	Version string
	Path    string // under the mirror
	SHA256  string
	Root    string // the folder inside the archive that holds bin/ruby
}

var rubyPlatformKeys = map[string]string{
	"linux-amd64": "x86_64_linux", "linux-arm64": "arm64_linux",
	"darwin-amd64": "el_capitan", "darwin-arm64": "arm64_big_sur", "windows-amd64": "x64",
}

func homebrewRuby(version, key, sha256 string) RubyBuild {
	return RubyBuild{version, "/Homebrew/homebrew-portable-ruby/releases/download/" + version + "/portable-ruby-" + version + "." + key + ".bottle.tar.gz",
		sha256, "portable-ruby/" + version}
}

func rubyInstaller(version, sha256 string) RubyBuild {
	return RubyBuild{version, "/oneclick/rubyinstaller2/releases/download/RubyInstaller-" + version + "-1/rubyinstaller-" + version + "-1-x64.7z",
		sha256, "rubyinstaller-" + version + "-1-x64"}
}

// RubyBuilds are the pinned builds per minor (ADR-0043): Homebrew's portable Ruby on Linux and
// macOS, RubyInstaller's archive on Windows; the TypeScript engine's list and digests.
var RubyBuilds = map[string]map[string]RubyBuild{
	"3.4": {
		"x86_64_linux":  homebrewRuby("3.4.6", "x86_64_linux", "40932a3950ccc8bf9d13d98e692e5518427cc66b4f9520956cec349629d25259"),
		"arm64_linux":   homebrewRuby("3.4.6", "arm64_linux", "8e99050efd36456f4740f1c5f048b75290dd646554b0c1b153eb831a9ae1e3e8"),
		"el_capitan":    homebrewRuby("3.4.6", "el_capitan", "99bec6d4440dc4f114754f7b9e18d79258a6dacc4089a9a50638e22a1e8665d0"),
		"arm64_big_sur": homebrewRuby("3.4.6", "arm64_big_sur", "62fe925f284cc38aac68b9a42b02cd90de753f8832e8866be3fd60558dd70f67"),
		"x64":           rubyInstaller("3.4.12", "3806f164377824bcb17e1cf39b17d967e2bdc01e8547ce0254cd786dbe2cfe13"),
	},
	"3.3": {
		"x86_64_linux":  homebrewRuby("3.3.8", "x86_64_linux", "2449f1f4cbfe2332caa8410cc487fd92fd26a8a74da9f6b8c98f39eb4235fd9a"),
		"arm64_linux":   homebrewRuby("3.3.8", "arm64_linux", "e0514b6cc7f3501381b333ee92d5310b8eadb2650086c12304fdbab69c68d16f"),
		"el_capitan":    homebrewRuby("3.3.8", "el_capitan", "ef0bc1da0f381f61f3e1fbc1abaf7616f66d1e2fff5eff3682645f966077392d"),
		"arm64_big_sur": homebrewRuby("3.3.8", "arm64_big_sur", "7645e2d653a335798030f6502e7834dfdbeeec5629429a1a34da5dbb2c57d63e"),
		"x64":           rubyInstaller("3.3.13", "590bc6a1a557ae0ae1630ca36be71a253d068b0298c302e9bf803d99a00a6516"),
	},
}

var rubyMinorText = regexp.MustCompile(`^(?:ruby-)?(\d+\.\d+)`)

// RubyMinor: "3.3.4" / "ruby-3.3" → "3.3".
func RubyMinor(version string) string {
	if m := rubyMinorText.FindStringSubmatch(strings.TrimSpace(version)); m != nil {
		return m[1]
	}
	return ""
}

// PickRubyBuild is the build for a version's minor on goos/goarch; nil when none is offered.
func PickRubyBuild(version, goos, goarch string, builds map[string]map[string]RubyBuild) (*RubyBuild, error) {
	key := rubyPlatformKeys[goos+"-"+goarch]
	if key == "" {
		return nil, fmt.Errorf("Ruby apps aren't supported on %s %s yet", goos, goarch)
	}
	if b, ok := builds[RubyMinor(version)][key]; ok {
		return &b, nil
	}
	return nil, nil
}

func rubyExecutable(home string) string { return filepath.Join(home, "bin", exeName("ruby")) }

// InstallRuby downloads a pinned build, checks its SHA-256, and keeps it at <dir>/<version>.
func InstallRuby(ctx context.Context, client *http.Client, dir, mirror string, b RubyBuild, log func(string)) (string, error) {
	target := filepath.Join(dir, b.Version)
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
	what := "Ruby " + b.Version
	archive := filepath.Join(work, path.Base(b.Path))
	if err := download.Verified(ctx, client, strings.TrimRight(mirror, "/")+b.Path, b.SHA256, download.SHA256, archive, what, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, archive, unpacked, what); err != nil {
		return "", err
	}
	root := filepath.Join(unpacked, filepath.FromSlash(b.Root))
	if !fileExists(rubyExecutable(root)) {
		return "", fmt.Errorf("Unexpected Ruby archive layout (%s/bin missing)", b.Root)
	}
	_ = os.RemoveAll(target)
	if err := os.Rename(root, target); err != nil {
		return "", err
	}
	if err := stamp(target); err != nil {
		return "", err
	}
	log("Installed " + what)
	return target, nil
}

// DefaultRuby is the minor used when a plan asks for none.
const DefaultRuby = "3.4"

// Ruby is managed Ruby (ADR-0043): a pinned build of the minor a plan asks for is downloaded,
// checked against its SHA-256 and kept under the data folder. Gems go to the app's own
// vendor/bundle; the user's own gem and Bundler settings are left out. A Ruby with no managed
// build is used from the computer when it's the right one.
type Ruby struct {
	DataDir string
	Mirror  string // github.com when empty
	Builds  map[string]map[string]RubyBuild
	Client  *http.Client
	// SystemRuby reports the ruby on the PATH (tests replace it).
	SystemRuby func(env []string) (executable, version string, ok bool)
	BaseEnv    func() map[string]string

	installs singleflight
}

func (r *Ruby) env(minor, workdir string) map[string]string {
	cache := filepath.Join(r.DataDir, "cache", "ruby")
	gems := filepath.Join(cache, "gems", minor)
	env := map[string]string{
		// Gems outside a bundle (Bundler's own version switch) stay in the data folder.
		"GEM_HOME": gems, "GEM_PATH": gems, "GEM_SPEC_CACHE": filepath.Join(cache, "specs"),
		// ~/.bundle and ~/.gemrc aren't read; the app's own .bundle/config still is.
		"BUNDLE_USER_HOME": filepath.Join(cache, "bundle"), "GEMRC": filepath.Join(cache, "gemrc"),
		"BUNDLE_JOBS": "4", "BUNDLE_SILENCE_ROOT_WARNING": "1",
		// rbenv/rvm settings from the user's shell would point at another Ruby.
		"RUBYOPT": "", "RUBYLIB": "",
		// Rails logs to the console, not only to log/*.log.
		"RAILS_LOG_TO_STDOUT": "1",
	}
	if workdir != "" {
		env["BUNDLE_PATH"] = filepath.Join(workdir, "vendor", "bundle")
	}
	return env
}

// Ensure finds or installs the Ruby a plan asks for.
func (r *Ruby) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	executable, version, source, err := r.locate(ctx, spec.Version, spec.Flexible != nil && *spec.Flexible, opts.Log)
	if err != nil {
		return nil, err
	}
	bin := filepath.Dir(executable)
	minor := RubyMinor(version)
	if minor == "" {
		minor = version
	}
	// bundle and gem are Ruby scripts (with .bat wrappers on Windows): run them with this Ruby.
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch s.Command {
		case "ruby":
			return executable, args, nil
		case "bundle", "bundler":
			return executable, append([]string{filepath.Join(bin, "bundle")}, args...), nil
		case "gem":
			return executable, append([]string{filepath.Join(bin, "gem")}, args...), nil
		}
		return s.Command, args, nil
	}
	rt := native.NewRuntime("ruby", version, source, []string{bin}, resolve)
	rt.Env = r.env(minor, opts.Workdir)
	return rt, nil
}

func (r *Ruby) locate(ctx context.Context, version string, flexible bool, log func(string)) (executable, found, source string, err error) {
	builds := r.Builds
	if builds == nil {
		builds = RubyBuilds
	}
	b, err := PickRubyBuild(version, runtime.GOOS, runtime.GOARCH, builds)
	if err != nil {
		return "", "", "", err
	}
	if b == nil && flexible {
		b, _ = PickRubyBuild(DefaultRuby, runtime.GOOS, runtime.GOARCH, builds)
	}
	minor := RubyMinor(version)
	if minor == "" {
		minor = version
	}
	reason := "no managed build of Ruby " + minor
	if b != nil {
		home, err := r.installs.do(b.Version, func() (string, error) {
			client := r.Client
			if client == nil {
				client = &http.Client{Timeout: 30 * time.Minute}
			}
			mirror := r.Mirror
			if mirror == "" {
				mirror = RubyDist
			}
			return InstallRuby(ctx, client, filepath.Join(r.DataDir, "runtimes", "ruby"), mirror, *b, log)
		})
		if err == nil {
			if b.Version != version && len(strings.Split(version, ".")) > 2 {
				log("Using Ruby " + b.Version + " for " + version + " (the closest one available)")
			}
			return rubyExecutable(home), b.Version, "managed", nil
		}
		reason = err.Error()
	}
	// Ruby already on the computer, when it's the minor the app asks for.
	find := r.SystemRuby
	if find == nil {
		find = findSystemRuby
	}
	if exe, v, ok := find(mapEnv(r.BaseEnv, nil)); ok && (flexible || RubyMinor(v) == RubyMinor(version)) {
		log("Using the Ruby " + v + " already on this computer (" + reason + ")")
		return exe, v, "system", nil
	}
	return "", "", "", fmt.Errorf("Ruby %s isn't available: %s. Run the app in Docker, or install Ruby %s on this computer.", version, reason, minor)
}

func findSystemRuby(env []string) (string, string, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "ruby", "-e", `print RUBY_VERSION, '\n', RbConfig.ruby`)
	cmd.Env = env
	hideWindow(cmd)
	out, err := cmd.Output()
	lines := newlines.Split(strings.TrimSpace(string(out)), -1)
	if err != nil || len(lines) < 2 || lines[0] == "" || lines[1] == "" {
		return "", "", false
	}
	return strings.TrimSpace(lines[1]), strings.TrimSpace(lines[0]), true
}

var newlines = regexp.MustCompile(`\r?\n`)
