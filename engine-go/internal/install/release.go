package install

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// The engine's releases (ADR-0059): each GitHub Release carries one selfhost executable per OS
// and engine.json, which lists them with their SHA-256, signed with the release key
// (engine.json.sig, Ed25519 over the file's exact bytes, base64). The engine updates itself from
// it, and the desktop app installs the engine from it (@selfhost/client-sdk/node does the same).
const (
	Releases      = "https://github.com/DevRoots-Studio/SelfHost-Helper/releases"
	ManifestName  = "engine.json"
	SignatureName = "engine.json.sig"
)

// EngineFile is one OS's executable in a release.
type EngineFile struct {
	Name   string `json:"name"`
	SHA256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

// Manifest is engine.json.
type Manifest struct {
	Format  int    `json:"format"`
	Version string `json:"version"`
	// Files are by PlatformKey: windows-x64, macos-arm64, macos-x64, linux-x64.
	Files map[string]EngineFile `json:"files"`
}

// PlatformKey is an OS and architecture's key in Manifest.Files, in Node's names (the releases
// are named for the TypeScript engine's process.platform and process.arch).
func PlatformKey(goos, goarch string) string {
	os := map[string]string{"windows": "windows", "darwin": "macos"}[goos]
	if os == "" {
		os = goos
	}
	arch := map[string]string{"amd64": "x64", "386": "ia32"}[goarch]
	if arch == "" {
		arch = goarch
	}
	return os + "-" + arch
}

// EngineFileName is the executable's name in a release: selfhost-1.1.0-windows-x64.exe.
func EngineFileName(version, key string) string {
	if strings.HasPrefix(key, "windows-") {
		return "selfhost-" + version + "-" + key + ".exe"
	}
	return "selfhost-" + version + "-" + key
}

// ParsePublicKey reads the release key's public half: SPKI PEM (its line breaks may be written
// as \n, to fit in -ldflags), or the base64 of its DER.
func ParsePublicKey(text string) (ed25519.PublicKey, error) {
	text = strings.TrimSpace(strings.ReplaceAll(text, `\n`, "\n"))
	der := []byte(nil)
	if block, _ := pem.Decode([]byte(text)); block != nil {
		der = block.Bytes
	} else if b, err := base64.StdEncoding.DecodeString(text); err == nil {
		der = b
	} else {
		return nil, errors.New("the release key isn't a public key")
	}
	key, err := x509.ParsePKIXPublicKey(der)
	if err != nil {
		return nil, fmt.Errorf("the release key isn't a public key: %w", err)
	}
	ed, ok := key.(ed25519.PublicKey)
	if !ok {
		return nil, errors.New("the release key isn't an Ed25519 key")
	}
	return ed, nil
}

// ReadManifest is the manifest, if signature is the release key's signature of data and it's
// well formed; otherwise an error saying what's wrong.
func ReadManifest(data []byte, signature string, key ed25519.PublicKey) (*Manifest, error) {
	sig, err := base64.StdEncoding.DecodeString(strings.TrimSpace(signature))
	if err != nil || len(key) != ed25519.PublicKeySize || !ed25519.Verify(key, data, sig) {
		return nil, fmt.Errorf("%s isn't signed with the release key", ManifestName)
	}
	var m Manifest
	if json.Unmarshal(data, &m) != nil || m.Format != 1 || m.Version == "" || m.Files == nil {
		return nil, fmt.Errorf("%s isn't in a format this version understands", ManifestName)
	}
	return &m, nil
}

// IsNewer reports whether version a is newer than b (1.2.0 > 1.1.9; a pre-release is older), as
// the TypeScript engine compares them.
func IsNewer(a, b string) bool {
	parse := func(v string) ([3]float64, string, bool) {
		parts := strings.Split(v, "-")
		var nums [3]float64
		for i, n := range strings.Split(parts[0], ".") {
			if i == 3 {
				break
			}
			// JavaScript's Number(n) || 0.
			if f, err := strconv.ParseFloat(strings.TrimSpace(n), 64); err == nil && !math.IsNaN(f) {
				nums[i] = f
			}
		}
		if len(parts) > 1 {
			return nums, parts[1], true
		}
		return nums, "", false
	}
	x, xpre, xHas := parse(a)
	y, ypre, yHas := parse(b)
	for i := range 3 {
		if d := x[i] - y[i]; d != 0 {
			return d > 0
		}
	}
	if xHas == yHas && xpre == ypre {
		return false
	}
	// JavaScript's truthiness: an empty pre-release counts as none here.
	if xpre == "" {
		return true // 1.1.0 > 1.1.0-beta
	}
	if ypre == "" {
		return false
	}
	return xpre > ypre
}

var httpClient = &http.Client{Timeout: 10 * time.Minute}

func fetch(ctx context.Context, url string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	res, err := httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s answered %d", url, res.StatusCode)
	}
	return io.ReadAll(res.Body)
}

// FetchLatest is the Latest release's manifest (under base, Releases/latest/download by
// default), checked against the release key.
func FetchLatest(ctx context.Context, key ed25519.PublicKey, base string) (*Manifest, error) {
	if base == "" {
		base = Releases + "/latest/download"
	}
	data, err := fetch(ctx, base+"/"+ManifestName)
	if err != nil {
		return nil, err
	}
	sig, err := fetch(ctx, base+"/"+SignatureName)
	if err != nil {
		return nil, err
	}
	return ReadManifest(data, string(sig), key)
}

// DownloadEngine downloads the engine for key (a PlatformKey) from m's release (under base,
// Releases/download/v<version> by default) into file, made executable, after checking its size
// and SHA-256 against the manifest.
func DownloadEngine(ctx context.Context, m *Manifest, key, file, base string) error {
	entry, ok := m.Files[key]
	if !ok {
		return fmt.Errorf("release %s has no engine for %s", m.Version, key)
	}
	if base == "" {
		base = Releases + "/download/v" + m.Version
	}
	data, err := fetch(ctx, base+"/"+entry.Name)
	if err != nil {
		return err
	}
	sum := sha256.Sum256(data)
	if int64(len(data)) != entry.Size || hex.EncodeToString(sum[:]) != entry.SHA256 {
		return fmt.Errorf("the download of %s doesn't match the release's list", entry.Name)
	}
	return os.WriteFile(file, data, 0o755)
}
