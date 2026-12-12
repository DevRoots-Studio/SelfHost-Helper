package detect

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Java apps (09-detection-pipeline, ADR-0040): Maven (pom.xml) or Gradle (build.gradle[.kts]),
// built with a managed JDK and the Maven or Gradle version the project's wrapper names. Spring
// Boot and Quarkus get the port and address as arguments; other apps run their jar.

const (
	// DefaultJava is the JDK when the app doesn't name one.
	DefaultJava = "21"
	// DefaultMaven and DefaultGradle are used when the project has no wrapper naming one.
	DefaultMaven  = "3.9.11"
	DefaultGradle = "8.14.3"
	// DefaultGradleForNewJava: Gradle 8 doesn't run on Java 25 and newer; Gradle 9 does.
	DefaultGradleForNewJava = "9.2.1"
)

var javaManagedEnv = map[string]bool{"PORT": true, "SERVER_PORT": true}

// --- pom.xml ------------------------------------------------------------------------------

type pom struct {
	artifactID, version, finalName *string
	packaging                      string
	properties                     map[string]string
	artifacts                      map[string]bool
	modules                        []string
}

var (
	xmlComment   = regexp.MustCompile(`<!--[\s\S]*?-->`)
	pomProperty  = regexp.MustCompile(`<([\w.-]+)>\s*([^<]*?)\s*</([\w.-]+)>`)
	pomArtifact  = regexp.MustCompile(`<artifactId>\s*([^<]+?)\s*</artifactId>`)
	pomModule    = regexp.MustCompile(`<module>\s*([^<]+?)\s*</module>`)
	pomReference = regexp.MustCompile(`\$\{([^}]+)\}`)
	javaVersion  = regexp.MustCompile(`^(?:1\.)?(\d+)`)
)

func xmlWithout(xml string, tags ...string) string {
	for _, tag := range tags {
		xml = regexp.MustCompile(`<`+tag+`\b[\s\S]*?</`+tag+`>`).ReplaceAllString(xml, "")
	}
	return xml
}

func xmlFirst(xml, tag string) *string {
	m := regexp.MustCompile(`<` + tag + `>\s*([^<]*?)\s*</` + tag + `>`).FindStringSubmatch(xml)
	if m == nil {
		return nil
	}
	return &m[1]
}

func xmlBlock(xml, tag string) *string {
	m := regexp.MustCompile(`<` + tag + `\b[^>]*>([\s\S]*?)</` + tag + `>`).FindStringSubmatch(xml)
	if m == nil {
		return nil
	}
	return &m[1]
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func nonEmpty(s *string) *string {
	if s == nil || *s == "" {
		return nil
	}
	return s
}

// parsePom is a small, forgiving reader: what detection needs from Maven's model.
func parsePom(text string) pom {
	xml := xmlComment.ReplaceAllString(text, "")
	parent := deref(xmlBlock(xml, "parent"))
	// The project's own coordinates: not the parent's, a dependency's or a plugin's.
	top := xmlWithout(xml, "parent", "dependencies", "dependencyManagement", "build", "profiles", "reporting", "properties", "modules")
	p := pom{properties: map[string]string{}, artifacts: map[string]bool{}, packaging: "jar"}
	for _, m := range pomProperty.FindAllStringSubmatch(deref(xmlBlock(xml, "properties")), -1) {
		if m[1] == m[3] { // JavaScript's <(name)>…</\1>
			p.properties[m[1]] = m[2]
		}
	}
	p.artifactID = nonEmpty(xmlFirst(top, "artifactId"))
	version := xmlFirst(top, "version")
	if version == nil {
		version = xmlFirst(parent, "version")
	}
	p.version = nonEmpty(version)
	if p.artifactID != nil {
		p.properties["project.artifactId"] = *p.artifactID
	}
	if p.version != nil {
		p.properties["project.version"] = *p.version
	}
	for _, m := range pomArtifact.FindAllStringSubmatch(xmlWithout(xml, "parent"), -1) {
		p.artifacts[m[1]] = true
	}
	if a := nonEmpty(xmlFirst(parent, "artifactId")); a != nil {
		p.artifacts[*a] = true
	}
	if pk := xmlFirst(top, "packaging"); pk != nil {
		p.packaging = *pk
	}
	if b := nonEmpty(xmlBlock(xml, "build")); b != nil {
		p.finalName = xmlFirst(*b, "finalName")
	}
	for _, m := range pomModule.FindAllStringSubmatch(deref(xmlBlock(xml, "modules")), -1) {
		p.modules = append(p.modules, m[1])
	}
	return p
}

// resolveProperties fills ${name} references; false if one can't be resolved.
func resolveProperties(value string, properties map[string]string) (string, bool) {
	out := value
	for i := 0; i < 5 && strings.Contains(out, "${"); i++ {
		out = pomReference.ReplaceAllStringFunc(out, func(all string) string {
			if v, ok := properties[all[2:len(all)-1]]; ok {
				return v
			}
			return all
		})
	}
	return out, !strings.Contains(out, "${")
}

// mavenJar is the jar `mvn package` leaves in target/, when the POM names it.
func mavenJar(p pom) string {
	name := ""
	switch {
	case p.finalName != nil:
		name = *p.finalName
	case p.artifactID != nil && p.version != nil:
		name = *p.artifactID + "-" + *p.version
	case p.artifactID != nil:
		name = *p.artifactID
	}
	if name == "" {
		return ""
	}
	if resolved, ok := resolveProperties(name, p.properties); ok && resolved != "" {
		return "target/" + resolved + ".jar"
	}
	return ""
}

// pomJavaVersion is the Java release the POM compiles for.
func pomJavaVersion(p pom) string {
	for _, key := range []string{"maven.compiler.release", "java.version", "maven.compiler.target", "maven.compiler.source"} {
		value := p.properties[key]
		if value == "" {
			continue
		}
		if resolved, ok := resolveProperties(value, p.properties); ok && resolved != "" {
			return normalizeJava(resolved)
		}
	}
	return ""
}

// normalizeJava: "1.8" → "8", "17.0.2" → "17"; "" when it isn't a version.
func normalizeJava(version string) string {
	m := javaVersion.FindStringSubmatch(strings.TrimSpace(version))
	if m == nil {
		return ""
	}
	n, err := strconv.Atoi(m[1])
	if err != nil {
		return m[1]
	}
	return strconv.Itoa(n)
}

var (
	distributionURL = regexp.MustCompile(`(?m)^\s*distributionUrl\s*=\s*([^\r\n]+)`)
	mavenDist       = regexp.MustCompile(`apache-maven-([\w.-]+?)-bin\.(?:zip|tar\.gz)`)
	gradleDist      = regexp.MustCompile(`gradle-([\w.-]+?)-(?:bin|all)\.zip`)
)

// wrapperVersion is the version a Maven or Gradle wrapper asks for.
func wrapperVersion(properties string, maven bool) string {
	url := ""
	if m := distributionURL.FindStringSubmatch(properties); m != nil {
		url = m[1]
	}
	pattern := gradleDist
	if maven {
		pattern = mavenDist
	}
	if m := pattern.FindStringSubmatch(url); m != nil {
		return m[1]
	}
	return ""
}

// --- build.gradle -------------------------------------------------------------------------

type gradleBuild struct {
	plugins       map[string]bool
	version, java string
}

var (
	blockComment       = regexp.MustCompile(`/\*[\s\S]*?\*/`)
	lineComment        = regexp.MustCompile(`(?m)(^|[^:])//[^\r\n]*`)
	gradlePluginID     = regexp.MustCompile(`\bid\s*\(?\s*["']([\w.-]+)["']`)
	gradleApply        = regexp.MustCompile(`apply\s+plugin\s*:\s*["']([\w.-]+)["']`)
	gradleShorthand    = regexp.MustCompile("(?m)^\\s*`?(application|java|java-library)`?\\s*$")
	gradleVersion      = regexp.MustCompile(`(?m)^\s*version\s*=?\s*["']([^"']+)["']`)
	gradleToolchain    = regexp.MustCompile(`JavaLanguageVersion\.of\(\s*["']?(\d+)`)
	gradleJvm          = regexp.MustCompile(`jvmToolchain\(\s*(\d+)`)
	gradleSourceCompat = regexp.MustCompile(`sourceCompatibility\s*=\s*(?:JavaVersion\.VERSION_(?:1_)?(\d+)|["']?([\d.]+))`)
	gradleRootName     = regexp.MustCompile(`rootProject\.name\s*=\s*["']([^"']+)["']`)
	gradlePropVersion  = regexp.MustCompile(`(?m)^\s*version\s*=\s*(\S+)`)
	gradleInclude      = regexp.MustCompile(`(?m)^\s*include\b`)
	gradleMainClass    = regexp.MustCompile(`mainClass(?:Name)?\s*(?:\.set\()?\s*=?\s*["']([\w.$]+)["']`)
	sdkmanJava         = regexp.MustCompile(`(?m)^\s*java\s*=\s*([\d.]+)`)
)

func stripGradleComments(text string) string {
	return lineComment.ReplaceAllString(blockComment.ReplaceAllString(text, ""), "${1}")
}

func parseGradleBuild(text string) gradleBuild {
	src := stripGradleComments(text)
	g := gradleBuild{plugins: map[string]bool{}}
	for _, re := range []*regexp.Regexp{gradlePluginID, gradleApply, gradleShorthand} {
		for _, m := range re.FindAllStringSubmatch(src, -1) {
			g.plugins[m[1]] = true
		}
	}
	if m := gradleVersion.FindStringSubmatch(src); m != nil {
		g.version = m[1]
	}
	java := ""
	if m := gradleToolchain.FindStringSubmatch(src); m != nil {
		java = m[1]
	} else if m := gradleJvm.FindStringSubmatch(src); m != nil {
		java = m[1]
	} else if m := gradleSourceCompat.FindStringSubmatch(src); m != nil {
		java = m[1]
		if java == "" {
			java = m[2]
		}
	}
	if java != "" {
		g.java = normalizeJava(java)
	}
	return g
}

func gradleJar(name, version string) string {
	if version != "" {
		return "build/libs/" + name + "-" + version + ".jar"
	}
	return "build/libs/" + name + ".jar"
}

// --- the detector -------------------------------------------------------------------------

type javaBuildPlan struct {
	maven       bool
	toolVersion string
	pinnedTool  bool
	framework   string // "spring-boot", "quarkus" or ""
	java        string
	build       contract.Step
	start       *contract.Step
	name        string
	warnings    []string
}

func gradleStep(task string) contract.Step {
	return contract.Step{Command: "gradle", Args: []string{"--no-daemon", "-x", "test", task}}
}

func javaStart(framework, jar, quarkusDir string) *contract.Step {
	switch framework {
	case "spring-boot":
		return &contract.Step{Command: "java", Args: []string{"-jar", jar, "--server.port=" + pyPort, "--server.address=" + pyHost}}
	case "quarkus":
		return &contract.Step{Command: "java", Args: []string{"-Dquarkus.http.port=" + pyPort, "-Dquarkus.http.host=" + pyHost, "-jar", quarkusDir + "/quarkus-app/quarkus-run.jar"}}
	}
	return &contract.Step{Command: "java", Args: []string{"-jar", jar}}
}

const runsOnItsOwn = "Make sure the jar runs on its own (it names a Main-Class and bundles its libraries)."

func mavenPlan(s *Snapshot) javaBuildPlan {
	text, _ := s.ReadText("pom.xml")
	p := parsePom(text)
	framework := ""
	springStarter, quarkus := false, false
	for a := range p.artifacts {
		springStarter = springStarter || strings.HasPrefix(a, "spring-boot-starter")
		quarkus = quarkus || strings.HasPrefix(a, "quarkus-")
	}
	if p.artifacts["spring-boot-starter-parent"] || p.artifacts["spring-boot-maven-plugin"] || springStarter {
		framework = "spring-boot"
	} else if quarkus {
		framework = "quarkus"
	}
	wrapper := ""
	if s.Has(".mvn/wrapper/maven-wrapper.properties") {
		props, _ := s.ReadText(".mvn/wrapper/maven-wrapper.properties")
		wrapper = wrapperVersion(props, true)
	}
	b := javaBuildPlan{maven: true, toolVersion: DefaultMaven, pinnedTool: wrapper != "", framework: framework,
		java: pomJavaVersion(p), build: contract.Step{Command: "mvn", Args: []string{"-B", "-DskipTests", "package"}}, warnings: []string{}}
	if wrapper != "" {
		b.toolVersion = wrapper
	}
	jar := mavenJar(p)
	switch {
	case len(p.modules) > 0:
		b.warnings = append(b.warnings, "This is a multi-module build ("+strings.Join(p.modules, ", ")+"). Set the start command to the module that runs.")
	case p.packaging != "jar":
		b.warnings = append(b.warnings, "It's packaged as a "+p.packaging+", which needs an application server to run.")
	case framework == "quarkus" || jar != "":
		b.start = javaStart(framework, jar, "target")
	default:
		b.warnings = append(b.warnings, "Couldn't work out the jar's name from pom.xml. Set the start command by hand.")
	}
	if b.start != nil && framework == "" {
		b.warnings = append(b.warnings, runsOnItsOwn)
	}
	if p.artifactID != nil {
		b.name = *p.artifactID
	}
	return b
}

func gradlePlan(s *Snapshot) javaBuildPlan {
	script := "build.gradle"
	if s.Has("build.gradle.kts") {
		script = "build.gradle.kts"
	}
	text, _ := s.ReadText(script)
	g := parseGradleBuild(text)
	var settings *string
	for _, f := range []string{"settings.gradle.kts", "settings.gradle"} {
		if t, ok := s.ReadText(f); ok && s.Has(f) {
			settings = &t
			break
		}
	}
	name := s.FolderName
	if settings != nil {
		name = *settings // JavaScript: (settings && rootName) ?? folder; "" stays ""
		if *settings != "" {
			name = s.FolderName
			if m := gradleRootName.FindStringSubmatch(stripGradleComments(*settings)); m != nil {
				name = m[1]
			}
		}
	}
	version := g.version
	if version == "" {
		props, _ := s.ReadText("gradle.properties")
		if m := gradlePropVersion.FindStringSubmatch(props); m != nil {
			version = m[1]
		}
	}
	framework := ""
	if g.plugins["org.springframework.boot"] {
		framework = "spring-boot"
	} else if g.plugins["io.quarkus"] {
		framework = "quarkus"
	}
	wrapper := ""
	if s.Has("gradle/wrapper/gradle-wrapper.properties") {
		props, _ := s.ReadText("gradle/wrapper/gradle-wrapper.properties")
		wrapper = wrapperVersion(props, false)
	}
	b := javaBuildPlan{toolVersion: DefaultGradle, pinnedTool: wrapper != "", framework: framework, java: g.java, name: name, warnings: []string{}}
	if wrapper != "" {
		b.toolVersion = wrapper
	}
	multi := settings != nil && gradleInclude.MatchString(*settings)
	mainClass := ""
	if m := gradleMainClass.FindStringSubmatch(text); m != nil {
		mainClass = m[1]
	}
	switch {
	case framework == "spring-boot":
		b.build = gradleStep("bootJar")
		if name != "" {
			b.start = javaStart(framework, gradleJar(name, version), "build")
		}
	case framework == "quarkus":
		b.build = gradleStep("quarkusBuild")
		b.start = javaStart(framework, "", "build")
	case g.plugins["application"] && mainClass != "" && name != "":
		// installDist puts the app and its libraries in build/install/<name>/lib; java expands *.
		b.build = gradleStep("installDist")
		b.start = &contract.Step{Command: "java", Args: []string{"-cp", "build/install/" + name + "/lib/*", mainClass}}
	default:
		b.build = gradleStep("assemble")
		if name != "" {
			b.start = javaStart("", gradleJar(name, version), "build")
			b.warnings = append(b.warnings, runsOnItsOwn)
		}
	}
	if multi && framework == "" {
		b.warnings = append(b.warnings, "This is a multi-project build. Check that the start command runs the right project.")
	}
	if b.start == nil {
		b.warnings = append(b.warnings, "Couldn't work out what to run. Set the start command by hand.")
	}
	return b
}

// pinnedJava is .java-version ("17", "21.0.2") or .sdkmanrc ("java=21.0.2-tem").
func pinnedJava(s *Snapshot) string {
	if text, _ := s.ReadText(".java-version"); strings.TrimSpace(text) != "" {
		return normalizeJava(strings.TrimSpace(text))
	}
	text, _ := s.ReadText(".sdkmanrc")
	if m := sdkmanJava.FindStringSubmatch(text); m != nil {
		return normalizeJava(m[1])
	}
	return ""
}

func javaDetector(s *Snapshot) *Detection {
	maven := s.Has("pom.xml")
	if !maven && !s.Has("build.gradle") && !s.Has("build.gradle.kts") {
		return nil
	}
	var p javaBuildPlan
	if maven {
		p = mavenPlan(s)
	} else {
		p = gradlePlan(s)
	}
	java := pinnedJava(s)
	if java == "" {
		java = p.java
	}
	version := java
	if version == "" {
		version = DefaultJava
	}
	if n, err := strconv.Atoi(version); !p.maven && !p.pinnedTool && err == nil && n >= 25 {
		p.toolVersion = DefaultGradleForNewJava
	}
	what := map[string]string{"spring-boot": "a Spring Boot app", "quarkus": "a Quarkus app", "": "a Java app"}[p.framework]
	tool, toolID := "Gradle", "gradle"
	if p.maven {
		tool, toolID = "Maven", "maven"
	}
	explanation := []string{"This is " + what + ", built with " + tool + " " + p.toolVersion + "."}
	if java != "" {
		explanation = append(explanation, "It runs on Java "+version+" (Eclipse Temurin).")
	} else {
		explanation = append(explanation, "It runs on Java "+version+" (Eclipse Temurin; the app doesn't name a version).")
	}
	if p.start != nil {
		explanation = append(explanation, "It starts with: "+strings.Join(append([]string{p.start.Command}, p.start.Args...), " "))
	}
	warnings := append([]string{}, p.warnings...)
	if p.start != nil && !usesPlaceholders(p.start.Args) {
		warnings = append(warnings, "Make sure the app listens on the port in the PORT setting.")
	}
	pm := toolID + "@" + p.toolVersion
	plan := contract.Plan{Detector: "java", Runtime: &contract.PlanRuntime{Name: "java", Version: version, Source: "managed"},
		PackageManager: &pm, Install: []contract.Step{}, Build: []contract.Step{p.build}, Start: p.start, Workdir: ".",
		Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}}, Env: envFromExamples(s, javaManagedEnv), Notes: explanation}
	if java == "" {
		yes := true
		plan.Runtime.Flexible = &yes
	}
	if p.start != nil {
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	switch {
	case p.start == nil:
		plan.Confidence = 0.3
	case p.framework != "":
		plan.Confidence = 0.9
	default:
		plan.Confidence = 0.75
	}
	d := &Detection{Confidence: plan.Confidence, Specificity: 1, Plan: plan, Explanation: explanation, Warnings: warnings, SuggestedName: p.name}
	if p.framework != "" {
		d.Specificity = 2
	}
	return d
}
