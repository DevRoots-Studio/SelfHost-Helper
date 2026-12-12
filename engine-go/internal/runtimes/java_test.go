package runtimes

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

func tarGz(files map[string]string) []byte {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		_ = tw.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: int64(len(body)), Typeflag: tar.TypeReg})
		_, _ = tw.Write([]byte(body))
	}
	_ = tw.Close()
	_ = gz.Close()
	return buf.Bytes()
}

func zipOf(files map[string]string) []byte {
	var buf bytes.Buffer
	z := zip.NewWriter(&buf)
	for name, body := range files {
		w, _ := z.Create(name)
		_, _ = w.Write([]byte(body))
	}
	_ = z.Close()
	return buf.Bytes()
}

func TestJavaHelpers(t *testing.T) {
	u, _ := TemurinURL("https://api.example/", "21", "darwin", "arm64")
	if u != "https://api.example/v3/assets/latest/21/hotspot?architecture=aarch64&image_type=jdk&os=mac&vendor=eclipse" {
		t.Fatal(u)
	}
	if featureOf("jdk-21.0.5+11") != "21" || featureOf("jdk8u432-b06") != "8" || featureOf("x") != "" {
		t.Fatal("features")
	}
	a := ParseTemurinAssets([]byte(`[{"release_name":"jdk-21"},{"release_name":"jdk-21.0.5+11","binary":{"package":{"link":"l","name":"n","checksum":"c"}}}]`))
	if a == nil || a.ReleaseName != "jdk-21.0.5+11" || a.Link != "l" {
		t.Fatal(a)
	}
	if u, sum, sha512 := BuildToolURLs("maven", "3.9.11", ""); !sha512 || sum != u+".sha512" ||
		u != "https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/3.9.11/apache-maven-3.9.11-bin.tar.gz" {
		t.Fatal(u)
	}
	dir := t.TempDir()
	for _, n := range []string{"jdk-21.0.10+7", "jdk-21.0.9+10", "jdk-17.0.2+8", "jdk8u432-b06"} {
		_ = os.MkdirAll(filepath.Join(dir, n), 0o755)
		_ = stamp(filepath.Join(dir, n))
	}
	_ = os.MkdirAll(filepath.Join(dir, "jdk-25-incomplete"), 0o755)
	if got := strings.Join(InstalledJDKs(dir, "21"), ","); got != "jdk-21.0.10+7,jdk-21.0.9+10" {
		t.Fatal(got)
	}
	if got := strings.Join(InstalledJDKs(dir, ""), ","); got != "jdk8u432-b06,jdk-21.0.10+7,jdk-21.0.9+10,jdk-17.0.2+8" { // as JavaScript sorts them
		t.Fatal(got)
	}
	// Both ways Gradle's script starts it.
	home := t.TempDir()
	_ = os.MkdirAll(filepath.Join(home, "bin"), 0o755)
	_ = os.WriteFile(filepath.Join(home, "bin", "gradle"), []byte("DEFAULT_JVM_OPTS='\"-Xmx64m\" \"-Xms64m\" \"-javaagent:$APP_HOME/lib/agents/gradle-instrumentation-agent-8.14.jar\"'\r\nexec \"$JAVACMD\" -jar \"$APP_HOME/lib/gradle-gradle-cli-main-8.14.jar\"\n"), 0o755)
	args, err := GradleLaunch(home)
	if err != nil || strings.Join(args, " ") != "-Xmx64m -Xms64m -javaagent:"+filepath.Join(home, "lib", "agents", "gradle-instrumentation-agent-8.14.jar")+
		" -Dorg.gradle.appname=gradle -jar "+filepath.Join(home, "lib", "gradle-gradle-cli-main-8.14.jar") {
		t.Fatal(args, err)
	}
	_ = os.WriteFile(filepath.Join(home, "bin", "gradle"), []byte("CLASSPATH=$APP_HOME/lib/gradle-launcher-7.6.jar\n"), 0o755)
	if args, _ := GradleLaunch(home); args[len(args)-1] != "org.gradle.launcher.GradleMain" {
		t.Fatal(args)
	}
	// A zip can't write outside its folder.
	bad := filepath.Join(t.TempDir(), "bad.zip")
	_ = os.WriteFile(bad, zipOf(map[string]string{"../escape.txt": "x"}), 0o644)
	if err := unzip(bad, t.TempDir()); err == nil {
		t.Fatal("zip slip")
	}
}

// A fake Adoptium, Maven Central and gradle.org.
func TestManagedJava(t *testing.T) {
	release := "jdk-21.0.5+11"
	jdkFiles := map[string]string{release + "/bin/" + exeName("java"): "", release + "/bin/" + exeName("jar"): ""}
	var jdk []byte
	if runtime.GOOS == "windows" {
		jdk = zipOf(jdkFiles)
	} else {
		jdk = tarGz(jdkFiles)
	}
	maven := tarGz(map[string]string{"apache-maven-3.9.11/lib/maven-core.jar": "", "apache-maven-3.9.11/boot/plexus-classworlds-2.9.0.jar": "",
		"apache-maven-3.9.11/bin/m2.conf": "", "apache-maven-3.9.11/conf/settings.xml": "<settings xmlns=\"x\">\n</settings>\n"})
	gradle := zipOf(map[string]string{"gradle-8.14.3/lib/gradle-launcher-8.14.3.jar": "",
		"gradle-8.14.3/bin/gradle": "CLASSPATH=$APP_HOME/lib/gradle-launcher-8.14.3.jar\n"})
	hex256 := func(b []byte) string { s := sha256.Sum256(b); return hex.EncodeToString(s[:]) }
	hex512 := func(b []byte) string { s := sha512.Sum512(b); return hex.EncodeToString(s[:]) }
	var offline atomic.Bool
	var server *httptest.Server
	server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if offline.Load() {
			http.Error(w, "down", http.StatusBadGateway)
			return
		}
		switch {
		case strings.HasPrefix(r.URL.Path, "/v3/assets/latest/21/hotspot"):
			fmt.Fprintf(w, `[{"release_name":%q,"binary":{"package":{"link":"%s/jdk","name":"jdk.archive","checksum":%q}}}]`, release, server.URL, hex256(jdk))
		case strings.HasPrefix(r.URL.Path, "/v3/assets/latest/"):
			_, _ = w.Write([]byte("[]"))
		case r.URL.Path == "/jdk":
			_, _ = w.Write(jdk)
		case strings.HasSuffix(r.URL.Path, "apache-maven-3.9.11-bin.tar.gz"):
			_, _ = w.Write(maven)
		case strings.HasSuffix(r.URL.Path, "apache-maven-3.9.11-bin.tar.gz.sha512"):
			_, _ = w.Write([]byte(hex512(maven)))
		case r.URL.Path == "/gradle-8.14.3-bin.zip":
			_, _ = w.Write(gradle)
		case r.URL.Path == "/gradle-8.14.3-bin.zip.sha256":
			_, _ = w.Write([]byte(hex256(gradle) + "  gradle-8.14.3-bin.zip\n"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	dataDir, app := t.TempDir(), t.TempDir()
	noSystem := func() (string, string, bool) { return "", "", false }
	j := &Java{DataDir: dataDir, API: server.URL, MavenMirror: server.URL, GradleMirror: server.URL, SystemJava: noSystem}
	var logs []string
	log := func(l string) { logs = append(logs, l) }
	rt, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "21"},
		native.RuntimeOptions{PackageManager: "maven@3.9.11", Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err, logs)
	}
	home := filepath.Join(dataDir, "runtimes", "java", release)
	java := filepath.Join(home, "bin", exeName("java"))
	if rt.Version != "21.0.5+11" || rt.Source != "managed" || rt.Env["JAVA_HOME"] != home {
		t.Fatal(rt)
	}
	repo := filepath.Join(dataDir, "cache", "maven", "repository")
	settings, _ := os.ReadFile(filepath.Join(dataDir, "tools", "maven", "3.9.11", "conf", "settings.xml"))
	if !strings.Contains(string(settings), "<settings xmlns=\"x\">\n  <localRepository>"+repo+"</localRepository>") {
		t.Fatal(string(settings))
	}
	cmd, args, err := rt.Resolve(contract.Step{Command: "./mvnw", Args: []string{"-B", "package"}})
	if err != nil || cmd != java || args[0] != "-classpath" || !strings.HasSuffix(args[1], "plexus-classworlds-2.9.0.jar") ||
		args[len(args)-3] != "org.codehaus.plexus.classworlds.launcher.Launcher" || !contains(args, "-Dmaven.repo.local="+repo) ||
		!contains(args, "-Dmaven.multiModuleProjectDirectory="+app) {
		t.Fatal(cmd, args, err)
	}
	if _, _, err := rt.Resolve(contract.Step{Command: "gradle", Args: []string{}}); err == nil || !strings.Contains(err.Error(), "isn't built with Gradle") {
		t.Fatal(err)
	}
	if cmd, _, _ := rt.Resolve(contract.Step{Command: "jar", Args: []string{}}); cmd != filepath.Join(home, "bin", exeName("jar")) {
		t.Fatal(cmd)
	}
	if b, _ := os.ReadFile(filepath.Join(dataDir, "cache", "gradle", "gradle.properties")); string(b) != "org.gradle.daemon=false\n" {
		t.Fatal(string(b))
	}
	// Gradle: unzipped, and started from its script.
	rt, err = j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "21"},
		native.RuntimeOptions{PackageManager: "gradle@8.14.3", Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err)
	}
	if _, args, err := rt.Resolve(contract.Step{Command: "gradle", Args: []string{"build"}}); err != nil || args[len(args)-2] != "org.gradle.launcher.GradleMain" || args[len(args)-1] != "build" {
		t.Fatal(args, err)
	}
	// A release that isn't offered, and offline fallbacks.
	if _, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "11"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "No Java 11 build for this computer") {
		t.Fatal(err)
	}
	yes := true
	if rt, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "11", Flexible: &yes}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "21.0.5+11" {
		t.Fatal(err)
	}
	offline.Store(true)
	logs = nil
	if rt, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "21"}, native.RuntimeOptions{Log: log}); err != nil || rt.Version != "21.0.5+11" ||
		!strings.Contains(strings.Join(logs, "\n"), "Using already installed Java 21.0.5+11") {
		t.Fatal(err, logs)
	}
	j.SystemJava = func() (string, string, bool) { return "/usr/lib/jvm/17", "17", true }
	if rt, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "17"}, native.RuntimeOptions{Log: log}); err != nil || rt.Source != "system" {
		t.Fatal(err)
	}
	if _, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "25"}, native.RuntimeOptions{Log: log}); err == nil ||
		!strings.Contains(err.Error(), "Java 25 isn't available") {
		t.Fatal(err)
	}
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// Against Adoptium, Maven Central and gradle.org (SELFHOST_JAVA_DOWNLOAD_TEST=1): a real JDK and
// Maven build and run a jar, and a real Gradle starts.
func TestRealJava(t *testing.T) {
	if os.Getenv("SELFHOST_JAVA_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_JAVA_DOWNLOAD_TEST=1 to download a JDK, Maven and Gradle")
	}
	dataDir, app := t.TempDir(), t.TempDir()
	_ = os.WriteFile(filepath.Join(app, "pom.xml"), []byte(`<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion><groupId>x</groupId><artifactId>hello</artifactId><version>1</version>
  <properties><maven.compiler.release>21</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>
  <build><plugins><plugin><artifactId>maven-jar-plugin</artifactId><version>3.4.2</version>
    <configuration><archive><manifest><mainClass>Hello</mainClass></manifest></archive></configuration></plugin></plugins></build>
</project>`), 0o644)
	_ = os.MkdirAll(filepath.Join(app, "src", "main", "java"), 0o755)
	_ = os.WriteFile(filepath.Join(app, "src", "main", "java", "Hello.java"), []byte(`public class Hello { public static void main(String[] a) { System.out.println("hello from " + System.getProperty("java.version")); } }`), 0o644)
	j := &Java{DataDir: dataDir}
	log := func(l string) {
		if !strings.Contains(l, "%") {
			t.Log(l)
		}
	}
	run := func(rt *native.Runtime, s contract.Step) string {
		cmd, args, err := rt.Resolve(s)
		if err != nil {
			t.Fatal(err)
		}
		c := exec.Command(cmd, args...)
		c.Dir, c.Env = app, os.Environ()
		for k, v := range rt.Env {
			c.Env = append(c.Env, k+"="+v)
		}
		out, err := c.CombinedOutput()
		if err != nil {
			t.Fatal(cmd, args, string(out), err)
		}
		return strings.TrimSpace(string(out))
	}
	rt, err := j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "21"}, native.RuntimeOptions{PackageManager: "maven@3.9.11", Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err)
	}
	run(rt, contract.Step{Command: "mvn", Args: []string{"-B", "-q", "-DskipTests", "package"}})
	out := run(rt, contract.Step{Command: "java", Args: []string{"-jar", "target/hello-1.jar"}})
	if !strings.HasPrefix(out, "hello from 21.") {
		t.Fatal(out)
	}
	rt, err = j.Ensure(context.Background(), &contract.PlanRuntime{Name: "java", Version: "21"}, native.RuntimeOptions{PackageManager: "gradle@8.14.3", Workdir: app, Log: log})
	if err != nil {
		t.Fatal(err)
	}
	if v := run(rt, contract.Step{Command: "gradle", Args: []string{"--no-daemon", "--version"}}); !strings.Contains(v, "Gradle 8.14.3") {
		t.Fatal(v)
	}
	t.Log(runtime.GOOS, rt.Version, "→", out)
}
