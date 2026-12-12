package runtimes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// DotnetMetadata is Microsoft's release metadata: every SDK with its files and SHA-512 (ADR-0041).
const DotnetMetadata = "https://builds.dotnet.microsoft.com/dotnet/release-metadata"

// DotnetSdk is one SDK download.
type DotnetSdk struct{ Version, URL, Name, Hash string }

// DotnetRid is a computer's runtime identifier (linux-x64, osx-arm64, win-x64).
func DotnetRid(goos, goarch string) (string, error) {
	osName := map[string]string{"linux": "linux", "darwin": "osx", "windows": "win"}[goos]
	cpu := map[string]string{"amd64": "x64", "arm64": "arm64"}[goarch]
	if osName == "" || cpu == "" {
		return "", fmt.Errorf(".NET apps aren't supported on %s %s yet", goos, goarch)
	}
	return osName + "-" + cpu, nil
}

var (
	dotnetChannel = regexp.MustCompile(`^(\d+\.\d+)`)
	dotnetSplit   = regexp.MustCompile(`[.-]`)
	dotnetOnly    = regexp.MustCompile(`^\d+\.\d+$`)
	dotnetVersion = regexp.MustCompile(`^\d+\.\d+\.\d+`)
)

func dotnetChannelOf(v string) string {
	if m := dotnetChannel.FindStringSubmatch(v); m != nil {
		return m[1]
	}
	return ""
}

func jsParseInt(s string) int {
	n, _ := strconv.Atoi(jsDigits(s))
	return n
}

// jsDigits is what JavaScript's parseInt reads from the start of s.
func jsDigits(s string) string {
	s = strings.TrimSpace(s)
	end := 0
	if end < len(s) && (s[0] == '-' || s[0] == '+') {
		end++
	}
	start := end
	for end < len(s) && s[end] >= '0' && s[end] <= '9' {
		end++
	}
	if end == start {
		return ""
	}
	return s[:end]
}

// CompareDotnet orders SDK versions; a preview comes before its release.
func CompareDotnet(a, b string) int {
	pa, pb := dotnetSplit.Split(a, -1), dotnetSplit.Split(b, -1)
	for i := 0; i < max(len(pa), len(pb)); i++ {
		var x, y int
		if i < len(pa) {
			x = jsParseInt(pa[i])
		}
		if i < len(pb) {
			y = jsParseInt(pb[i])
		}
		if x != y {
			return x - y
		}
	}
	bool01 := func(b bool) int {
		if b {
			return 1
		}
		return 0
	}
	return bool01(strings.Contains(b, "-")) - bool01(strings.Contains(a, "-"))
}

// band: 8.0.404 → 8.0.4, the SDKs of one feature band.
func band(v string) string {
	parts := append(dotnetSplit.Split(v, -1), "", "")
	patch := "NaN"
	if n, err := strconv.ParseFloat(strings.TrimSpace(parts[2]), 64); err == nil {
		patch = strconv.FormatFloat(math.Floor(n/100), 'f', -1, 64)
	}
	return parts[0] + "." + parts[1] + "." + patch
}

// SdkMatches reports whether an SDK version satisfies a channel ("8.0", its newest release) or
// an exact version from global.json (that one, else a newer patch of its feature band).
func SdkMatches(version, wanted string) bool {
	if dotnetOnly.MatchString(wanted) {
		return dotnetChannelOf(version) == wanted && !strings.Contains(version, "-")
	}
	return version == wanted || (band(version) == band(wanted) && CompareDotnet(version, wanted) >= 0 && !strings.Contains(version, "-"))
}

// PickSdk is the best SDK in a channel's releases.json for a rid: the exact one, else the newest.
func PickSdk(body []byte, wanted, rid string) *DotnetSdk {
	var doc struct {
		Releases []struct {
			Sdks []struct {
				Version string                                  `json:"version"`
				Files   []struct{ Rid, Name, URL, Hash string } `json:"files"`
			} `json:"sdks"`
		} `json:"releases"`
	}
	if json.Unmarshal(body, &doc) != nil {
		return nil
	}
	archive := ".tar.gz"
	if strings.HasPrefix(rid, "win-") {
		archive = ".zip"
	}
	var found []DotnetSdk
	for _, r := range doc.Releases {
		for _, sdk := range r.Sdks {
			var file *DotnetSdk
			for _, f := range sdk.Files {
				if f.Rid == rid && strings.HasSuffix(f.Name, archive) {
					file = &DotnetSdk{sdk.Version, f.URL, f.Name, f.Hash}
					break
				}
			}
			if sdk.Version == "" || file == nil || file.URL == "" || file.Hash == "" || file.Name == "" || !SdkMatches(sdk.Version, wanted) {
				continue
			}
			found = append(found, *file)
		}
	}
	for i := range found {
		if found[i].Version == wanted {
			return &found[i]
		}
	}
	if len(found) == 0 {
		return nil
	}
	sort.SliceStable(found, func(i, j int) bool { return CompareDotnet(found[i].Version, found[j].Version) > 0 })
	return &found[0]
}

// InstalledSdks are complete installs under dir satisfying wanted (any, if empty), newest first.
func InstalledSdks(dir, wanted string) []string {
	entries, _ := os.ReadDir(dir)
	var out []string
	for _, e := range entries {
		n := e.Name()
		if dotnetVersion.MatchString(n) && (wanted == "" || SdkMatches(n, wanted)) && installed(filepath.Join(dir, n)) {
			out = append(out, n)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return CompareDotnet(out[i], out[j]) > 0 })
	return out
}

// InstallSdk downloads an SDK, checks its SHA-512, and keeps it at <dir>/<version>. Idempotent.
func InstallSdk(ctx context.Context, client *http.Client, dir string, sdk DotnetSdk, log func(string)) (string, error) {
	target := filepath.Join(dir, sdk.Version)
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
	what := ".NET SDK " + sdk.Version
	archive := filepath.Join(work, filepath.Base(sdk.Name))
	if err := download.Verified(ctx, client, sdk.URL, sdk.Hash, download.SHA512, archive, what, log); err != nil {
		return "", err
	}
	// The archive's root is the SDK itself (dotnet, sdk/, shared/), with no folder around it.
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, archive, unpacked, what); err != nil {
		return "", err
	}
	if !fileExists(filepath.Join(unpacked, exeName("dotnet"))) {
		return "", errors.New("Unexpected .NET SDK archive layout (dotnet missing)")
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

// DefaultDotnetChannel is used when a plan asks for no version.
const DefaultDotnetChannel = "10.0"

// Dotnet is managed .NET (ADR-0041): the SDK a plan asks for (a channel's newest, or the version
// global.json pins) is downloaded from Microsoft's release metadata, checked against its SHA-512,
// and kept under the data folder with NuGet's packages. No build servers outlive a build, and
// nothing is read from or written to the user's own .NET setup.
type Dotnet struct {
	DataDir  string
	Metadata string // builds.dotnet.microsoft.com when empty
	Client   *http.Client

	installs singleflight
}

func (d *Dotnet) dir() string { return filepath.Join(d.DataDir, "runtimes", "dotnet") }

func (d *Dotnet) client() *http.Client {
	if d.Client == nil {
		return &http.Client{Timeout: 30 * time.Minute}
	}
	return d.Client
}

func (d *Dotnet) env(home string) map[string]string {
	cache := filepath.Join(d.DataDir, "cache")
	return map[string]string{
		"DOTNET_ROOT":              home,
		"DOTNET_MULTILEVEL_LOOKUP": "0",
		// The CLI's first-run files and tools, and NuGet's packages, stay in the data folder.
		"DOTNET_CLI_HOME":                    filepath.Join(cache, "dotnet"),
		"NUGET_PACKAGES":                     filepath.Join(cache, "nuget", "packages"),
		"DOTNET_NOLOGO":                      "1",
		"DOTNET_CLI_TELEMETRY_OPTOUT":        "1",
		"DOTNET_SKIP_FIRST_TIME_EXPERIENCE":  "1",
		"DOTNET_GENERATE_ASPNET_CERTIFICATE": "false",
		// An app built for an older .NET runs on the SDK's newer runtime when its own isn't here.
		"DOTNET_ROLL_FORWARD": "Major",
		// Builds run once and finish: no MSBuild nodes or compiler servers left behind.
		"MSBUILDDISABLENODEREUSE":       "1",
		"DOTNET_CLI_USE_MSBUILD_SERVER": "0",
		"UseSharedCompilation":          "false",
	}
}

// Ensure finds or installs the SDK a plan asks for.
func (d *Dotnet) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	wanted := DefaultDotnetChannel
	if dotnetChannelOf(spec.Version) != "" {
		wanted = spec.Version
	}
	version, err := d.locate(ctx, wanted, spec.Flexible != nil && *spec.Flexible, opts.Log)
	if err != nil {
		return nil, err
	}
	home := filepath.Join(d.dir(), version)
	dotnet := filepath.Join(home, exeName("dotnet"))
	rt := native.NewRuntime("dotnet", version, "managed", []string{home}, func(s contract.Step) (string, []string, error) {
		if s.Command == "dotnet" {
			return dotnet, append([]string{}, s.Args...), nil
		}
		return s.Command, append([]string{}, s.Args...), nil
	})
	rt.Env = d.env(home)
	return rt, nil
}

func (d *Dotnet) locate(ctx context.Context, wanted string, flexible bool, log func(string)) (string, error) {
	installedNow := ""
	if list := InstalledSdks(d.dir(), wanted); len(list) > 0 {
		installedNow = list[0]
	}
	var picked string
	reason := func() error {
		channel := dotnetChannelOf(wanted)
		metadata := d.Metadata
		if metadata == "" {
			metadata = DotnetMetadata
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(metadata, "/")+"/"+channel+"/releases.json", nil)
		if err != nil {
			return err
		}
		res, err := d.client().Do(req)
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return fmt.Errorf(".NET %s isn't offered (HTTP %d)", channel, res.StatusCode)
		}
		body, err := io.ReadAll(res.Body)
		if err != nil {
			return err
		}
		rid, err := DotnetRid(runtime.GOOS, runtime.GOARCH)
		if err != nil {
			return err
		}
		sdk := PickSdk(body, wanted, rid)
		if sdk == nil {
			return fmt.Errorf("No .NET SDK %s for this computer", wanted)
		}
		if installedNow != sdk.Version {
			log("Getting the .NET SDK " + sdk.Version + "…")
		}
		if _, err := d.installs.do(sdk.Version, func() (string, error) { return InstallSdk(ctx, d.client(), d.dir(), *sdk, log) }); err != nil {
			return err
		}
		picked = sdk.Version
		return nil
	}()
	if reason == nil {
		return picked, nil
	}
	// Offline, or the metadata is unreachable: an installed SDK that fits.
	fallback := installedNow
	if fallback == "" && flexible {
		if list := InstalledSdks(d.dir(), ""); len(list) > 0 {
			fallback = list[0]
		}
	}
	if fallback != "" {
		log(fmt.Sprintf("Using the already installed .NET SDK %s (%s)", fallback, reason))
		return fallback, nil
	}
	return "", fmt.Errorf("The .NET SDK %s isn't available: %s", wanted, reason)
}
