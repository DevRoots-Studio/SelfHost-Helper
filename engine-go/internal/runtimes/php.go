package runtimes

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path"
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

const (
	// StaticPHPDist is static-php-cli's builds for Linux and macOS (a single static php).
	StaticPHPDist = "https://dl.static-php.dev/static-php-cli/common"
	// WindowsPHPDist is the PHP project's Windows builds; releases.json lists each minor's latest.
	WindowsPHPDist = "https://windows.php.net/downloads/releases"
	ComposerDist   = "https://getcomposer.org/download"
	// ComposerVersion and ComposerSHA256 pin Composer, as getcomposer.org and GitHub publish it.
	ComposerVersion = "2.11.2"
	ComposerSHA256  = "dd158c0afd41d15fac89e1b4e47b5d42911fe316c3687cd5edac98319b25d028"
	// DefaultPHP is the minor used when a plan asks for none.
	DefaultPHP = "8.4"
)

// PHPBuild is one PHP download: a file under the dist (or releases.json's path on Windows).
type PHPBuild struct{ Version, File, SHA256 string }

var staticPHPKeys = map[string]string{"linux-amd64": "linux-x86_64", "linux-arm64": "linux-aarch64",
	"darwin-amd64": "macos-x86_64", "darwin-arm64": "macos-aarch64"}

func staticPHP(version, key, sha256 string) PHPBuild {
	return PHPBuild{version, "php-" + version + "-cli-" + key + ".tar.gz", sha256}
}

// StaticPHPBuilds are the pinned static builds per minor (ADR-0044), the TypeScript engine's
// list and digests (static-php.dev publishes none, so they were computed from the files).
var StaticPHPBuilds = map[string]map[string]PHPBuild{
	"8.5": {
		"linux-x86_64":  staticPHP("8.5.8", "linux-x86_64", "517a18e0f0874de35669fe134eb3c52508e128a6d1da5bf890760cb800ada410"),
		"linux-aarch64": staticPHP("8.5.8", "linux-aarch64", "af995ef6b3187b39932a00714dfb97e44bfa40a9243c4c29f61f19d583950753"),
		"macos-x86_64":  staticPHP("8.5.8", "macos-x86_64", "05751000c6643f82e8377ed19d55bc159f84bbed46ace1fcc6f62be9866c787c"),
		"macos-aarch64": staticPHP("8.5.8", "macos-aarch64", "cba9bd8b38b51ef2c7cebf02af689e4481bbd07f65edc0b63d3a43b04e0c9db7"),
	},
	"8.4": {
		"linux-x86_64":  staticPHP("8.4.23", "linux-x86_64", "1aeed5bc7967977ca5b1da7163acd91bf9ba3ac56037045d4e91ee2ff2712bb7"),
		"linux-aarch64": staticPHP("8.4.23", "linux-aarch64", "0978d89157292bcc9268a34a73a4d5d2793f8dff1403b5138a94d2af6b7a09b0"),
		"macos-x86_64":  staticPHP("8.4.23", "macos-x86_64", "bd1c20f355e73a9f807b24ba62fd98f3a57bc08d063ebb3aa6393909e01ce89e"),
		"macos-aarch64": staticPHP("8.4.23", "macos-aarch64", "bba286e442796dbd420d778a016e2817b31d5036d11b3ba316d19a60de912cdc"),
	},
	"8.3": {
		"linux-x86_64":  staticPHP("8.3.32", "linux-x86_64", "d7ff2bc40846f4efed2757e5929f7469c96f672fbf33eb4bb80cd695534750fe"),
		"linux-aarch64": staticPHP("8.3.32", "linux-aarch64", "e7644c646a62c44627d00e3deff498eeb943814adcc948b3de42a8ebfe07aaf2"),
		"macos-x86_64":  staticPHP("8.3.32", "macos-x86_64", "aad1365eb29a6788c59494d39bc71ef5f72a8a384495b0d6004007a768449f8b"),
		"macos-aarch64": staticPHP("8.3.32", "macos-aarch64", "1cc8148750bd1722031daba1618825a8b7d0a3830bb92c50d8dd844a1dcfb306"),
	},
}

var phpMinorText = regexp.MustCompile(`^(\d+\.\d+)`)

// PHPMinor: "8.3.4" / "8.3" → "8.3".
func PHPMinor(version string) string {
	if m := phpMinorText.FindStringSubmatch(strings.TrimSpace(version)); m != nil {
		return m[1]
	}
	return ""
}

// orderedKeys are an object's keys in file order.
func orderedKeys(raw []byte) []string {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil
	}
	var keys []string
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return keys
		}
		keys = append(keys, t.(string))
		var skip json.RawMessage
		if dec.Decode(&skip) != nil {
			return keys
		}
	}
	return keys
}

var ntsBuild = regexp.MustCompile(`^nts-v[sc]\d+-x64$`)

// PickWindowsPHP is the first non-thread-safe x64 build of a minor in releases.json.
func PickWindowsPHP(releases []byte, minor string) *PHPBuild {
	var all map[string]json.RawMessage
	if json.Unmarshal(releases, &all) != nil {
		return nil
	}
	var entry map[string]json.RawMessage
	if json.Unmarshal(all[minor], &entry) != nil {
		return nil
	}
	var version string
	if json.Unmarshal(entry["version"], &version) != nil || version == "" {
		return nil
	}
	for _, key := range orderedKeys(all[minor]) {
		if !ntsBuild.MatchString(key) {
			continue
		}
		var build struct {
			Zip struct {
				Path   any `json:"path"`
				SHA256 any `json:"sha256"`
			} `json:"zip"`
		}
		_ = json.Unmarshal(entry[key], &build)
		p, ok1 := build.Zip.Path.(string)
		sum, ok2 := build.Zip.SHA256.(string)
		if ok1 && ok2 {
			return &PHPBuild{version, p, sum}
		}
	}
	return nil
}

// windowsExtensions are DLLs the Windows build ships but doesn't turn on.
var windowsExtensions = []string{"curl", "fileinfo", "gd", "intl", "mbstring", "openssl", "pdo_mysql", "pdo_pgsql", "pdo_sqlite", "sqlite3", "zip"}

// WindowsPHPIni is php.ini for the Windows build, next to php.exe, where PHP looks first.
func WindowsPHPIni() string {
	lines := []string{"; Written by SelfHost Helper (ADR-0044).", `extension_dir = "ext"`}
	for _, e := range windowsExtensions {
		lines = append(lines, "extension="+e)
	}
	return strings.Join(append(lines, ""), "\r\n")
}

// InstallPHP downloads a PHP build, checks its SHA-256, and keeps it at <dir>/<version>.
func InstallPHP(ctx context.Context, client *http.Client, dir, url string, b PHPBuild, log func(string)) (string, error) {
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
	what := "PHP " + b.Version
	archive := filepath.Join(work, path.Base(b.File))
	if err := download.Verified(ctx, client, url, b.SHA256, download.SHA256, archive, what, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, archive, unpacked, what); err != nil {
		return "", err
	}
	php := filepath.Join(unpacked, exeName("php"))
	if !fileExists(php) {
		return "", errors.New("Unexpected PHP archive layout (no php binary)")
	}
	if runtime.GOOS == "windows" {
		if err := os.WriteFile(filepath.Join(unpacked, "php.ini"), []byte(WindowsPHPIni()), 0o644); err != nil {
			return "", err
		}
	} else {
		_ = os.Chmod(php, 0o755)
	}
	_ = os.RemoveAll(target)
	if err := os.Rename(unpacked, target); err != nil {
		return "", err
	}
	if err := stamp(target); err != nil {
		return "", err
	}
	log("Installed " + what)
	return target, nil
}

// WriteComposerShims puts composer (and composer.bat) beside the phar, for the console.
func WriteComposerShims(dir string) error {
	if err := os.WriteFile(filepath.Join(dir, "composer"), []byte("#!/bin/sh\nexec php \"$(dirname \"$0\")/composer.phar\" \"$@\"\n"), 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "composer.bat"), []byte("@php \"%~dp0composer.phar\" %*\r\n"), 0o644)
}

// InstallComposer keeps Composer's phar at <dir>/<version>/composer.phar, checked, with shims.
func InstallComposer(ctx context.Context, client *http.Client, dir, dist, version, sha256 string, log func(string)) (string, error) {
	target := filepath.Join(dir, version)
	phar := filepath.Join(target, "composer.phar")
	if installed(target) {
		return phar, nil
	}
	if err := os.MkdirAll(target, 0o755); err != nil {
		return "", err
	}
	if err := download.Verified(ctx, client, strings.TrimRight(dist, "/")+"/"+version+"/composer.phar", sha256, download.SHA256, phar, "Composer "+version, log); err != nil {
		return "", err
	}
	if err := WriteComposerShims(target); err != nil {
		return "", err
	}
	return phar, stamp(target)
}

// PHP is managed PHP (ADR-0044): a static build (Linux, macOS) or the PHP project's Windows
// build of the minor a plan asks for, checked and kept under the data folder, with a pinned
// Composer. Packages go to the app's vendor; the user's own php.ini and Composer settings are
// left out.
type PHP struct {
	DataDir      string
	StaticDist   string
	WindowsDist  string
	ComposerDist string
	Builds       map[string]map[string]PHPBuild
	Client       *http.Client
	// SystemPHP reports the php on the PATH (tests replace it).
	SystemPHP func(env []string) (executable, version string, ok bool)
	BaseEnv   func() map[string]string

	mu       sync.Mutex
	index    []byte
	indexAt  time.Time
	composer singleflight
	installs singleflight
}

func (p *PHP) dir() string { return filepath.Join(p.DataDir, "runtimes", "php") }

func (p *PHP) client() *http.Client {
	if p.Client == nil {
		return &http.Client{Timeout: 30 * time.Minute}
	}
	return p.Client
}

func (p *PHP) env() map[string]string {
	cache := filepath.Join(p.DataDir, "cache", "composer")
	env := map[string]string{
		"COMPOSER_HOME": filepath.Join(cache, "home"), "COMPOSER_CACHE_DIR": filepath.Join(cache, "files"),
		"COMPOSER_NO_INTERACTION": "1", "COMPOSER_ALLOW_SUPERUSER": "1", "COMPOSER_NO_AUDIT": "1",
		// Only the managed build's own settings: no system php.ini or conf.d scan.
		"PHPRC": "", "PHP_INI_SCAN_DIR": "",
	}
	// The built-in server answers several requests at once; it can't fork on Windows.
	if runtime.GOOS != "windows" {
		env["PHP_CLI_SERVER_WORKERS"] = "4"
	}
	return env
}

// Ensure gets the PHP a plan asks for, and Composer.
func (p *PHP) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	php, version, source, err := p.locate(ctx, spec.Version, spec.Flexible != nil && *spec.Flexible, opts.Log)
	if err != nil {
		return nil, err
	}
	dist := p.ComposerDist
	if dist == "" {
		dist = ComposerDist
	}
	composer, err := p.composer.do("composer", func() (string, error) {
		return InstallComposer(ctx, p.client(), filepath.Join(p.DataDir, "tools", "composer"), dist, ComposerVersion, ComposerSHA256, opts.Log)
	})
	if err != nil {
		return nil, fmt.Errorf("Couldn't get Composer, which installs PHP packages: %w", err)
	}
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch s.Command {
		case "php":
			return php, args, nil
		case "composer":
			return php, append([]string{composer}, args...), nil
		}
		return s.Command, args, nil
	}
	dirs := []string{filepath.Dir(php), filepath.Dir(composer)}
	if opts.Workdir != "" {
		dirs = append(dirs, filepath.Join(opts.Workdir, "vendor", "bin"))
	}
	rt := native.NewRuntime("php", version, source, dirs, resolve)
	rt.Env = p.env()
	return rt, nil
}

// installedPHP are installed builds of a minor, newest first.
func (p *PHP) installedPHP(minor string) []string {
	entries, _ := os.ReadDir(p.dir())
	var out []string
	for _, e := range entries {
		if PHPMinor(e.Name()) == minor && installed(filepath.Join(p.dir(), e.Name())) {
			out = append(out, e.Name())
		}
	}
	patch := func(v string) int {
		parts := strings.Split(v, ".")
		if len(parts) < 3 {
			return 0
		}
		n, _ := strconv.Atoi(parts[2])
		return n
	}
	sort.SliceStable(out, func(i, j int) bool { return patch(out[i]) > patch(out[j]) })
	return out
}

// build is the build for a minor here, and where to download it.
func (p *PHP) build(ctx context.Context, minor string) (*PHPBuild, string, error) {
	if runtime.GOOS == "windows" {
		if runtime.GOARCH != "amd64" {
			return nil, "", errors.New("PHP on Windows is only offered for x64")
		}
		dist := p.WindowsDist
		if dist == "" {
			dist = WindowsPHPDist
		}
		dist = strings.TrimRight(dist, "/")
		p.mu.Lock()
		index, fresh := p.index, time.Since(p.indexAt) <= indexTTL
		p.mu.Unlock()
		if index == nil || !fresh {
			req, err := http.NewRequestWithContext(ctx, http.MethodGet, dist+"/releases.json", nil)
			if err != nil {
				return nil, "", err
			}
			res, err := p.client().Do(req)
			if err != nil {
				return nil, "", err
			}
			defer res.Body.Close()
			if res.StatusCode != http.StatusOK {
				return nil, "", fmt.Errorf("PHP's Windows releases aren't reachable (HTTP %d)", res.StatusCode)
			}
			if index, err = io.ReadAll(res.Body); err != nil {
				return nil, "", err
			}
			p.mu.Lock()
			p.index, p.indexAt = index, time.Now()
			p.mu.Unlock()
		}
		b := PickWindowsPHP(index, minor)
		if b == nil {
			return nil, "", nil
		}
		return b, dist + "/" + b.File, nil
	}
	key := staticPHPKeys[runtime.GOOS+"-"+runtime.GOARCH]
	if key == "" {
		return nil, "", fmt.Errorf("PHP apps aren't supported on %s %s yet", runtime.GOOS, runtime.GOARCH)
	}
	builds := p.Builds
	if builds == nil {
		builds = StaticPHPBuilds
	}
	b, ok := builds[minor][key]
	if !ok {
		return nil, "", nil
	}
	dist := p.StaticDist
	if dist == "" {
		dist = StaticPHPDist
	}
	return &b, strings.TrimRight(dist, "/") + "/" + b.File, nil
}

func (p *PHP) locate(ctx context.Context, version string, flexible bool, log func(string)) (executable, found, source string, err error) {
	wanted := PHPMinor(version)
	if wanted == "" {
		wanted = DefaultPHP
	}
	minors := []string{wanted}
	if flexible && wanted != DefaultPHP {
		minors = append(minors, DefaultPHP)
	}
	reason := "no managed build of PHP " + wanted
	for _, minor := range minors {
		home, v, err := func() (string, string, error) {
			b, url, err := p.build(ctx, minor)
			if err != nil || b == nil {
				return "", "", err
			}
			home, err := p.installs.do(b.Version, func() (string, error) { return InstallPHP(ctx, p.client(), p.dir(), url, *b, log) })
			return home, b.Version, err
		}()
		if err == nil && home != "" {
			return filepath.Join(home, exeName("php")), v, "managed", nil
		}
		if err != nil {
			reason = err.Error()
			// Offline: an installed build of that minor still does.
			if list := p.installedPHP(minor); len(list) > 0 {
				log(fmt.Sprintf("Using the already installed PHP %s (%s)", list[0], reason))
				return filepath.Join(p.dir(), list[0], exeName("php")), list[0], "managed", nil
			}
		}
	}
	find := p.SystemPHP
	if find == nil {
		find = findSystemPHP
	}
	if exe, v, ok := find(mapEnv(p.BaseEnv, nil)); ok && (flexible || PHPMinor(v) == wanted) {
		log("Using the PHP " + v + " already on this computer (" + reason + ")")
		return exe, v, "system", nil
	}
	return "", "", "", fmt.Errorf("PHP %s isn't available: %s. Run the app in Docker, or install PHP %s on this computer.", wanted, reason, wanted)
}

func findSystemPHP(env []string) (string, string, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "php", "-r", "echo PHP_VERSION, PHP_EOL, PHP_BINARY;")
	cmd.Env = env
	hideWindow(cmd)
	out, err := cmd.Output()
	lines := newlines.Split(strings.TrimSpace(string(out)), -1)
	if err != nil || len(lines) < 2 || lines[0] == "" || lines[1] == "" {
		return "", "", false
	}
	return strings.TrimSpace(lines[1]), strings.TrimSpace(lines[0]), true
}
