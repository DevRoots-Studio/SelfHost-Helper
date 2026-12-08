// Package domains is apps' domains with automatic HTTPS (ADR-0025, ADR-0052): a managed Caddy,
// configured from the engine's database and restarted when its domains change.
package domains

import (
	"context"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
)

// Route is a domain and the local port of the app it serves.
type Route struct {
	Hostname string
	Port     int
}

// Settings are where Caddy listens, and the email for the certificate authority.
type Settings struct {
	HTTPPort  int     `json:"httpPort"`
	HTTPSPort int     `json:"httpsPort"`
	Email     *string `json:"email"`
}

// DefaultSettings are ports 80 and 443, and no email.
var DefaultSettings = Settings{HTTPPort: 80, HTTPSPort: 443}

var emailLike = regexp.MustCompile(`^[^\s@]+@[^\s@]+\.[^\s@]+$`)

// Valid reports whether these are settings the contract allows.
func (s Settings) Valid() bool {
	ok := func(p int) bool { return p >= 1 && p <= 65535 }
	return ok(s.HTTPPort) && ok(s.HTTPSPort) && (s.Email == nil || (len(*s.Email) <= 200 && emailLike.MatchString(*s.Email)))
}

type obj = map[string]any

// Config is Caddy's whole configuration (JSON, ADR-0052): one HTTPS server with a route per
// domain to its app on 127.0.0.1, automatic certificates, HTTP redirected to HTTPS, the admin API
// off, and its certificates kept under the engine's data folder.
func Config(routes []Route, s Settings, storageDir string) obj {
	list := []obj{}
	for _, r := range routes {
		list = append(list, obj{
			"match":    []obj{{"host": []string{r.Hostname}}},
			"handle":   []obj{{"handler": "reverse_proxy", "upstreams": []obj{{"dial": fmt.Sprintf("127.0.0.1:%d", r.Port)}}}},
			"terminal": true,
		})
	}
	apps := obj{"http": obj{
		"http_port":  s.HTTPPort,
		"https_port": s.HTTPSPort,
		"servers":    obj{"selfhost": obj{"listen": []string{fmt.Sprintf(":%d", s.HTTPSPort)}, "routes": list}},
	}}
	if s.Email != nil && *s.Email != "" {
		apps["tls"] = obj{"automation": obj{"policies": []obj{{"issuers": []obj{
			{"module": "acme", "email": *s.Email}, {"module": "zerossl", "email": *s.Email},
		}}}}}
	}
	return obj{
		"admin":   obj{"disabled": true},
		"storage": obj{"module": "file_system", "root": storageDir},
		"logging": obj{"logs": obj{"default": obj{"level": "INFO", "encoder": obj{"format": "json"}}}},
		"apps":    apps,
	}
}

var (
	scheme    = regexp.MustCompile(`^https?://`)
	afterHost = regexp.MustCompile(`/.*$`)
	label     = regexp.MustCompile(`^[a-z0-9-]{1,63}$`)
	digits    = regexp.MustCompile(`^\d+$`)
)

// NormalizeHostname is a hostname people can type (letters, digits and hyphens in dot-separated
// labels), or "" when it isn't one.
func NormalizeHostname(input string) string {
	host := strings.ToLower(strings.TrimSpace(input))
	host = afterHost.ReplaceAllString(scheme.ReplaceAllString(host, ""), "")
	host = strings.TrimSuffix(host, ".")
	parts := strings.Split(host, ".")
	if len(host) > 253 || len(parts) < 2 {
		return ""
	}
	for _, p := range parts {
		if !label.MatchString(p) || strings.HasPrefix(p, "-") || strings.HasSuffix(p, "-") {
			return ""
		}
	}
	if digits.MatchString(parts[len(parts)-1]) {
		return "" // an IP address isn't a domain
	}
	return host
}

// Version is the Caddy release that serves apps' domains.
const Version = "2.11.9"

const releases = "https://github.com/caddyserver/caddy/releases/download"

// digests are SHA-512 of each release asset, from the release's checksums file.
var digests = map[string]string{
	"linux_amd64":   "0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75",
	"linux_arm64":   "9e5e76d7888542924de2c25353ae87c5f77e2a22c5b1198633cae13688922282e05383d142599205c88d8d80eee5e967d291214d7abce4835329a191b20dd6e0",
	"mac_amd64":     "c36155058098d916a2f3049be3ade6ccb0a1cb0cf3cb50ee8806ea67d5249e567cf053024a5a4d2d50df5ec338c84c52aae1dfb147dfc62cabe1574a36d39282",
	"mac_arm64":     "166a8fdd183dc597ebe3a12d71e2e8eb313ab673ae8d3e286cb92bb0078d04233c23347543f7d7e8285b44136416e6718b0d106afe973de8ede4d81b6809c6bb",
	"windows_amd64": "98753d5d42650383d00619ac70917a217141f9e92314185bf6c1b8b439cfcfdf8393da0ebb4675c8cb3b23d29a19aabe99dc5aca64fa1bfc3a1ba22509b06871",
	"windows_arm64": "db5993910787c83ddb4b42b39c01d987b929f25bbf3b9a497090f2722ec96d140203c17ae8bbaceef2528195c31ebe8a52e043d25448e453b8e98153670eb9c8",
}

// Install is a Caddy download: where, from where, and for which computer.
type Install struct {
	Dir     string // <dataDir>/tools/caddy
	Mirror  string
	Client  *http.Client
	Log     func(string)
	GOOS    string
	GOARCH  string
	Digests map[string]string
	Version string
}

func executable(dir, goos string) string {
	if goos == "windows" {
		return filepath.Join(dir, "caddy.exe")
	}
	return filepath.Join(dir, "caddy")
}

func target(goos, goarch string) string {
	cpu := map[string]string{"amd64": "amd64", "arm64": "arm64"}[goarch]
	os := map[string]string{"linux": "linux", "darwin": "mac", "windows": "windows"}[goos]
	if cpu == "" || os == "" {
		return ""
	}
	return os + "_" + cpu
}

// Run downloads Caddy, checks it against the pinned SHA-512, and keeps it at
// <dir>/<version>/caddy; an install already there is used as it is.
func (in Install) Run(ctx context.Context) (string, error) {
	version, goos, goarch, sums := in.Version, in.GOOS, in.GOARCH, in.Digests
	if version == "" {
		version = Version
	}
	if goos == "" {
		goos, goarch = runtime.GOOS, runtime.GOARCH
	}
	if sums == nil {
		sums = digests
	}
	log := in.Log
	if log == nil {
		log = func(string) {}
	}
	dir := filepath.Join(in.Dir, version)
	exe := executable(dir, goos)
	if _, err := os.Stat(filepath.Join(dir, download.InstallMarker)); err == nil {
		if _, err := os.Stat(exe); err == nil {
			return exe, nil
		}
	}
	triple := target(goos, goarch)
	digest := sums[triple]
	if triple == "" || digest == "" {
		return "", fmt.Errorf("Caddy has no build for %s %s", goos, goarch)
	}
	kind := "tar.gz"
	if goos == "windows" {
		kind = "zip"
	}
	asset := fmt.Sprintf("caddy_%s_%s.%s", version, triple, kind)
	mirror := in.Mirror
	if mirror == "" {
		mirror = releases
	}
	if err := os.MkdirAll(in.Dir, 0o755); err != nil {
		return "", err
	}
	work, err := os.MkdirTemp(in.Dir, ".download-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	file := filepath.Join(work, asset)
	url := strings.TrimRight(mirror, "/") + "/v" + version + "/" + asset
	what := "Caddy " + version
	if err := download.Verified(ctx, in.Client, url, digest, download.SHA512, file, what, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, file, unpacked, "Caddy"); err != nil {
		return "", err
	}
	found := filepath.Join(unpacked, filepath.Base(exe))
	if _, err := os.Stat(found); err != nil {
		return "", fmt.Errorf("unexpected Caddy archive layout (%s missing)", filepath.Base(exe))
	}
	_ = os.RemoveAll(dir)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	if err := os.Rename(found, exe); err != nil {
		return "", err
	}
	if goos != "windows" {
		_ = os.Chmod(exe, 0o755)
	}
	if err := os.WriteFile(filepath.Join(dir, download.InstallMarker), []byte(nowISO()), 0o644); err != nil {
		return "", err
	}
	log("Installed Caddy " + version)
	return exe, nil
}
