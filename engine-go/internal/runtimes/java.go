package runtimes

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/download"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

const (
	// AdoptiumAPI lists Eclipse Temurin builds with their SHA-256 (ADR-0040).
	AdoptiumAPI = "https://api.adoptium.net"
	// MavenCentral publishes Maven with a .sha512; GradleDistributions publishes Gradle with a .sha256.
	MavenCentral        = "https://repo.maven.apache.org/maven2"
	GradleDistributions = "https://services.gradle.org/distributions"
)

// TemurinAsset is one JDK build from the Adoptium API.
type TemurinAsset struct{ ReleaseName, Link, Name, Checksum string }

// TemurinURL is the API address for the newest JDK of a feature release ("21").
func TemurinURL(api, feature, goos, goarch string) (string, error) {
	osName := map[string]string{"linux": "linux", "darwin": "mac", "windows": "windows"}[goos]
	cpu := map[string]string{"amd64": "x64", "arm64": "aarch64"}[goarch]
	if osName == "" || cpu == "" {
		return "", fmt.Errorf("Java apps aren't supported on %s %s yet", goos, goarch)
	}
	query := url.Values{"architecture": {cpu}, "image_type": {"jdk"}, "os": {osName}, "vendor": {"eclipse"}}
	return strings.TrimRight(api, "/") + "/v3/assets/latest/" + feature + "/hotspot?" + query.Encode(), nil
}

// ParseTemurinAssets reads the API's answer: the first complete asset.
func ParseTemurinAssets(body []byte) *TemurinAsset {
	var entries []struct {
		ReleaseName string `json:"release_name"`
		Binary      struct {
			Package struct{ Link, Name, Checksum string } `json:"package"`
		} `json:"binary"`
	}
	if json.Unmarshal(body, &entries) != nil {
		return nil
	}
	for _, e := range entries {
		p := e.Binary.Package
		if e.ReleaseName != "" && p.Link != "" && p.Name != "" && p.Checksum != "" {
			return &TemurinAsset{e.ReleaseName, p.Link, p.Name, p.Checksum}
		}
	}
	return nil
}

var jdkFeature = regexp.MustCompile(`^jdk-?(\d+)`)

// featureOf: "jdk-21.0.5+11" → "21", "jdk8u432-b06" → "8".
func featureOf(releaseName string) string {
	if m := jdkFeature.FindStringSubmatch(releaseName); m != nil {
		return m[1]
	}
	return ""
}

// javaHomeIn is where bin/java is inside an unpacked JDK (macOS keeps it under Contents/Home).
func javaHomeIn(root string) string {
	for _, home := range []string{root, filepath.Join(root, "Contents", "Home")} {
		if fileExists(filepath.Join(home, "bin", exeName("java"))) {
			return home
		}
	}
	return ""
}

var numericOrder = collate.New(language.Und, collate.Numeric)

// InstalledJDKs are complete installs under dir (of one feature release, if given), newest first.
func InstalledJDKs(dir, feature string) []string {
	entries, _ := os.ReadDir(dir)
	var out []string
	for _, e := range entries {
		f := featureOf(e.Name())
		if f != "" && (feature == "" || f == feature) && installed(filepath.Join(dir, e.Name())) {
			out = append(out, e.Name())
		}
	}
	sort.Slice(out, func(i, j int) bool { return numericOrder.CompareString(out[i], out[j]) > 0 })
	return out
}

func stamp(dir string) error {
	return os.WriteFile(filepath.Join(dir, download.InstallMarker), []byte(time.Now().UTC().Format(time.RFC3339Nano)), 0o644)
}

func onlyEntry(dir string) string {
	entries, _ := os.ReadDir(dir)
	if len(entries) == 0 {
		return ""
	}
	return entries[0].Name()
}

// InstallJDK downloads a JDK, checks it, and keeps it at <dir>/<release name>. Idempotent.
func InstallJDK(ctx context.Context, client *http.Client, dir string, a TemurinAsset, log func(string)) (string, error) {
	target := filepath.Join(dir, a.ReleaseName)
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
	what := "Java " + jdkPrefix.ReplaceAllString(a.ReleaseName, "")
	archive := filepath.Join(work, filepath.Base(a.Name))
	if err := download.Verified(ctx, client, a.Link, a.Checksum, download.SHA256, archive, what, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if err := download.Unpack(ctx, archive, unpacked, what); err != nil {
		return "", err
	}
	top := onlyEntry(unpacked)
	if top == "" || javaHomeIn(filepath.Join(unpacked, top)) == "" {
		return "", errors.New("Unexpected JDK archive layout (bin/java missing)")
	}
	_ = os.RemoveAll(target)
	if err := os.Rename(filepath.Join(unpacked, top), target); err != nil {
		return "", err
	}
	if err := stamp(target); err != nil {
		return "", err
	}
	log("Installed " + what)
	return target, nil
}

var jdkPrefix = regexp.MustCompile(`^jdk-?`)

// BuildToolURLs are where Maven or Gradle and its checksum are downloaded from.
func BuildToolURLs(tool, version, mirror string) (archive, checksum string, sha512 bool) {
	if tool == "maven" {
		if mirror == "" {
			mirror = MavenCentral
		}
		u := strings.TrimRight(mirror, "/") + "/org/apache/maven/apache-maven/" + version + "/apache-maven-" + version + "-bin.tar.gz"
		return u, u + ".sha512", true
	}
	if mirror == "" {
		mirror = GradleDistributions
	}
	u := strings.TrimRight(mirror, "/") + "/gradle-" + version + "-bin.zip"
	return u, u + ".sha256", false
}

var leadingDigest = regexp.MustCompile(`^(?i)([a-f0-9]{64,128})\b`)

// unzip extracts a zip archive into a folder, refusing entries that would land outside it.
func unzip(archive, into string) error {
	r, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer r.Close()
	root, _ := filepath.Abs(into)
	for _, f := range r.File {
		target := filepath.Join(root, filepath.FromSlash(f.Name))
		if target != root && !strings.HasPrefix(target, root+string(filepath.Separator)) {
			return fmt.Errorf("unsafe path in archive: %s", f.Name)
		}
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := func() error {
			src, err := f.Open()
			if err != nil {
				return err
			}
			defer src.Close()
			mode := os.FileMode(0o644)
			if f.Mode()&0o111 != 0 {
				mode = 0o755
			}
			dst, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
			if err != nil {
				return err
			}
			if _, err := io.Copy(dst, src); err != nil {
				dst.Close()
				return err
			}
			return dst.Close()
		}(); err != nil {
			return err
		}
	}
	return nil
}

// InstallBuildTool downloads Maven or Gradle, checks it against the checksum published next to
// it, and keeps it at <dir>/<tool>/<version>. Idempotent.
func InstallBuildTool(ctx context.Context, client *http.Client, dir, tool, version, repository, mirror string, log func(string)) (string, error) {
	target := filepath.Join(dir, tool, version)
	if installed(target) {
		return target, nil
	}
	name := "Gradle " + version
	if tool == "maven" {
		name = "Maven " + version
	}
	archiveURL, checksumURL, sha512 := BuildToolURLs(tool, version, mirror)
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		return "", err
	}
	work, err := os.MkdirTemp(filepath.Dir(target), ".download-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(work)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, checksumURL, nil)
	if err != nil {
		return "", err
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	sums, err := readAll(res)
	if err != nil {
		return "", fmt.Errorf("Couldn't get the checksum for %s (%v)", name, err)
	}
	m := leadingDigest.FindStringSubmatch(strings.TrimSpace(sums))
	if m == nil {
		return "", fmt.Errorf("No checksum published for %s", name)
	}
	algorithm := download.SHA256
	if sha512 {
		algorithm = download.SHA512
	}
	archive := filepath.Join(work, filepath.Base(archiveURL))
	if err := download.Verified(ctx, client, archiveURL, m[1], algorithm, archive, name, log); err != nil {
		return "", err
	}
	unpacked := filepath.Join(work, "unpacked")
	if err := os.Mkdir(unpacked, 0o755); err != nil {
		return "", err
	}
	if tool == "gradle" {
		err = unzip(archive, unpacked)
		if err != nil {
			err = fmt.Errorf("Couldn't unpack Gradle: %w", err)
		}
	} else {
		err = download.Unpack(ctx, archive, unpacked, name)
	}
	if err != nil {
		return "", err
	}
	top := onlyEntry(unpacked)
	if info, err := os.Stat(filepath.Join(unpacked, top, "lib")); top == "" || err != nil || !info.IsDir() {
		return "", fmt.Errorf("Unexpected %s archive layout (lib missing)", name)
	}
	home := filepath.Join(unpacked, top)
	if tool == "maven" && repository != "" {
		if err := SetMavenRepository(home, repository); err != nil {
			return "", err
		}
	}
	if tool == "gradle" && runtime.GOOS != "windows" {
		_ = os.Chmod(filepath.Join(home, "bin", "gradle"), 0o755)
	}
	_ = os.RemoveAll(target)
	if err := os.Rename(home, target); err != nil {
		return "", err
	}
	if err := stamp(target); err != nil {
		return "", err
	}
	log("Installed " + name)
	return target, nil
}

var settingsOpen = regexp.MustCompile(`<settings\b[^>]*>`)

// SetMavenRepository points Maven's global settings at the engine's repository.
func SetMavenRepository(home, repository string) error {
	file := filepath.Join(home, "conf", "settings.xml")
	b, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	settings := string(b)
	escaped := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(repository)
	if loc := settingsOpen.FindStringIndex(settings); loc != nil {
		settings = settings[:loc[1]] + "\n  <localRepository>" + escaped + "</localRepository>" + settings[loc[1]:]
	}
	return os.WriteFile(file, []byte(settings), 0o644)
}

var classworldsJar = regexp.MustCompile(`^plexus-classworlds-.*\.jar$`)

// MavenLaunch is the java arguments that start Maven, as bin/mvn would.
func MavenLaunch(home, workdir, repository string) ([]string, error) {
	boot := filepath.Join(home, "boot")
	entries, _ := os.ReadDir(boot)
	jar := ""
	for _, e := range entries {
		if classworldsJar.MatchString(e.Name()) {
			jar = e.Name()
			break
		}
	}
	if jar == "" {
		return nil, fmt.Errorf("Maven at %s has no plexus-classworlds jar", home)
	}
	return []string{"-classpath", filepath.Join(boot, jar),
		"-Dclassworlds.conf=" + filepath.Join(home, "bin", "m2.conf"),
		"-Dmaven.home=" + home,
		"-Dlibrary.jansi.path=" + filepath.Join(home, "lib", "jansi-native"),
		"-Dmaven.multiModuleProjectDirectory=" + workdir,
		"-Dmaven.repo.local=" + repository,
		"org.codehaus.plexus.classworlds.launcher.Launcher"}, nil
}

var (
	gradleJvmOpts   = regexp.MustCompile(`(?m)^DEFAULT_JVM_OPTS=([^\r\n]*)`)
	gradleJvmArg    = regexp.MustCompile(`(-X[\w]+|-javaagent:\$APP_HOME/([^"\\]+))`)
	gradleLaunchJar = regexp.MustCompile(`-jar\s+"\$APP_HOME/(lib/[^"]+\.jar)"`)
	gradleClasspath = regexp.MustCompile(`(?m)^CLASSPATH=\$APP_HOME/(lib/[^\s"]+\.jar)`)
)

// GradleLaunch is the java arguments that start Gradle, read from its own bin/gradle script so
// they follow each release.
func GradleLaunch(home string) ([]string, error) {
	b, err := os.ReadFile(filepath.Join(home, "bin", "gradle"))
	if err != nil {
		return nil, err
	}
	script := string(b)
	resolve := func(p string) string { return filepath.Join(home, filepath.FromSlash(p)) }
	var jvm []string
	if m := gradleJvmOpts.FindStringSubmatch(script); m != nil {
		for _, a := range gradleJvmArg.FindAllStringSubmatch(m[1], -1) {
			if a[2] != "" {
				jvm = append(jvm, "-javaagent:"+resolve(a[2]))
			} else {
				jvm = append(jvm, a[1])
			}
		}
	}
	jvm = append(jvm, "-Dorg.gradle.appname=gradle")
	if m := gradleLaunchJar.FindStringSubmatch(script); m != nil {
		return append(jvm, "-jar", resolve(m[1])), nil
	}
	if m := gradleClasspath.FindStringSubmatch(script); m != nil {
		return append(jvm, "-classpath", resolve(m[1]), "org.gradle.launcher.GradleMain"), nil
	}
	return nil, fmt.Errorf("Don't know how to start the Gradle at %s", home)
}

var (
	buildToolSpec  = regexp.MustCompile(`^(maven|gradle)@([\w.-]+)$`)
	javaFeature    = regexp.MustCompile(`^(?:1\.)?(\d+)`)
	mavenCommands  = map[string]bool{"mvn": true, "./mvnw": true, "mvnw": true}
	gradleCommands = map[string]bool{"gradle": true, "./gradlew": true, "gradlew": true}
)

// Java is managed Java (ADR-0040): an Eclipse Temurin JDK of the feature release the app asks
// for, and the Maven or Gradle its wrapper names, from official sources, checked, and kept under
// the data folder. Maven and Gradle start with java directly, never the wrapper scripts.
type Java struct {
	DataDir      string
	API          string // api.adoptium.net when empty
	MavenMirror  string
	GradleMirror string
	Client       *http.Client
	// SystemJava reports the java on the PATH (tests replace it).
	SystemJava func() (home, feature string, ok bool)

	jdks  singleflight
	tools singleflight
}

func (j *Java) client() *http.Client {
	if j.Client == nil {
		return &http.Client{Timeout: 30 * time.Minute}
	}
	return j.Client
}

func (j *Java) cache() string { return filepath.Join(j.DataDir, "cache") }

// Ensure gets the JDK and the build tool a plan asks for.
func (j *Java) Ensure(ctx context.Context, spec *contract.PlanRuntime, opts native.RuntimeOptions) (*native.Runtime, error) {
	feature := spec.Version
	if m := javaFeature.FindStringSubmatch(spec.Version); m != nil {
		feature = m[1]
	}
	flexible := spec.Flexible != nil && *spec.Flexible
	key := feature
	if flexible {
		key += "~"
	}
	packed, err := j.jdks.do(key, func() (string, error) {
		home, version, source, err := j.locate(ctx, feature, flexible, opts.Log)
		return home + "\n" + version + "\n" + source, err
	})
	if err != nil {
		return nil, err
	}
	parts := strings.SplitN(packed, "\n", 3)
	home, version, source := parts[0], parts[1], parts[2]

	tool, toolVersion, toolHome := "", "", ""
	if m := buildToolSpec.FindStringSubmatch(opts.PackageManager); m != nil {
		tool, toolVersion = m[1], m[2]
		mirror := j.GradleMirror
		if tool == "maven" {
			mirror = j.MavenMirror
		}
		toolHome, err = j.tools.do(tool+"@"+toolVersion, func() (string, error) {
			return InstallBuildTool(ctx, j.client(), filepath.Join(j.DataDir, "tools"), tool, toolVersion,
				filepath.Join(j.cache(), "maven", "repository"), mirror, opts.Log)
		})
		if err != nil {
			label := "Gradle"
			if tool == "maven" {
				label = "Maven"
			}
			return nil, fmt.Errorf("Couldn't get %s %s: %w", label, toolVersion, err)
		}
	}
	java := filepath.Join(home, "bin", exeName("java"))
	gradleHome := filepath.Join(j.cache(), "gradle")
	// Builds run once and finish: no Gradle daemon left behind after a deployment.
	if err := os.MkdirAll(gradleHome, 0o755); err != nil {
		return nil, err
	}
	if props := filepath.Join(gradleHome, "gradle.properties"); !fileExists(props) {
		_ = os.WriteFile(props, []byte("org.gradle.daemon=false\n"), 0o644)
	}
	needs := func(wanted, command string) (string, error) {
		if tool != wanted || toolHome == "" {
			label := "Gradle"
			if wanted == "maven" {
				label = "Maven"
			}
			return "", fmt.Errorf("This app isn't built with %s (%s)", label, command)
		}
		return toolHome, nil
	}
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch {
		case s.Command == "java":
			return java, args, nil
		case s.Command == "javac" || s.Command == "jar":
			return filepath.Join(filepath.Dir(java), exeName(s.Command)), args, nil
		case mavenCommands[s.Command]:
			mvn, err := needs("maven", s.Command)
			if err != nil {
				return "", nil, err
			}
			cwd := "."
			if s.Cwd != nil {
				cwd = *s.Cwd
			}
			workdir, _ := filepath.Abs(filepath.Join(opts.Workdir, cwd))
			launch, err := MavenLaunch(mvn, workdir, filepath.Join(j.cache(), "maven", "repository"))
			if err != nil {
				return "", nil, err
			}
			return java, append(launch, args...), nil
		case gradleCommands[s.Command]:
			gradle, err := needs("gradle", s.Command)
			if err != nil {
				return "", nil, err
			}
			launch, err := GradleLaunch(gradle)
			if err != nil {
				return "", nil, err
			}
			return java, append(launch, args...), nil
		}
		return s.Command, args, nil
	}
	dirs := []string{filepath.Dir(java)}
	if toolHome != "" {
		dirs = append(dirs, filepath.Join(toolHome, "bin"))
	}
	rt := native.NewRuntime("java", version, source, dirs, resolve)
	rt.Env = map[string]string{"JAVA_HOME": home, "GRADLE_USER_HOME": gradleHome}
	return rt, nil
}

func (j *Java) locate(ctx context.Context, feature string, flexible bool, log func(string)) (home, version, source string, err error) {
	dir := filepath.Join(j.DataDir, "runtimes", "java")
	managed := func(name string) (string, string, string, error) {
		root := filepath.Join(dir, name)
		h := javaHomeIn(root)
		if h == "" {
			h = root
		}
		return h, jdkPrefix.ReplaceAllString(name, ""), "managed", nil
	}
	installedNow := ""
	if list := InstalledJDKs(dir, feature); len(list) > 0 {
		installedNow = list[0]
	}
	var asset *TemurinAsset
	reason := func() error {
		api := j.API
		if api == "" {
			api = AdoptiumAPI
		}
		u, err := TemurinURL(api, feature, runtime.GOOS, runtime.GOARCH)
		if err != nil {
			return err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
		if err != nil {
			return err
		}
		res, err := j.client().Do(req)
		if err != nil {
			return err
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusOK {
			return fmt.Errorf("Java %s isn't offered (HTTP %d)", feature, res.StatusCode)
		}
		body, err := io.ReadAll(res.Body)
		if err != nil {
			return err
		}
		if asset = ParseTemurinAssets(body); asset == nil {
			return fmt.Errorf("No Java %s build for this computer", feature)
		}
		if installedNow != asset.ReleaseName {
			log("Getting Java " + feature + "…")
		}
		_, err = InstallJDK(ctx, j.client(), dir, *asset, log)
		return err
	}()
	if reason == nil {
		return managed(asset.ReleaseName)
	}
	// Offline, or the API is unreachable: an installed JDK of that release, then the computer's.
	fallback := installedNow
	if fallback == "" && flexible {
		if list := InstalledJDKs(dir, ""); len(list) > 0 {
			fallback = list[0]
		}
	}
	if fallback != "" {
		log(fmt.Sprintf("Using already installed Java %s (%s)", jdkPrefix.ReplaceAllString(fallback, ""), reason))
		return managed(fallback)
	}
	find := j.SystemJava
	if find == nil {
		find = findSystemJava
	}
	if h, f, ok := find(); ok && (flexible || f == feature) {
		log(fmt.Sprintf("Couldn't get Java %s (%s), so using the Java on this computer", feature, reason))
		return h, f, "system", nil
	}
	return "", "", "", fmt.Errorf("Java %s isn't available: %s", feature, reason)
}

var (
	javaHomeProp = regexp.MustCompile(`(?m)^\s*java\.home = ([^\r\n]+)`)
	javaSpecProp = regexp.MustCompile(`(?m)^\s*java\.specification\.version = ([^\r\n]+)`)
)

func findSystemJava() (string, string, bool) {
	cmd := exec.Command("java", "-XshowSettings:properties", "-version")
	hideWindow(cmd)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", "", false
	}
	h, s := javaHomeProp.FindSubmatch(out), javaSpecProp.FindSubmatch(out)
	if h == nil || s == nil {
		return "", "", false
	}
	home := strings.TrimSpace(string(h[1]))
	feature := strings.TrimPrefix(strings.TrimSpace(string(s[1])), "1.")
	return home, feature, home != "" && feature != ""
}
