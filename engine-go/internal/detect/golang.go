package detect

import (
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"
)

// Go apps (09-detection-pipeline, ADR-0038): a go.mod module with a main package, built with a
// managed Go into .selfhost/bin and run from there.

// GoOutputDir is where builds go, inside the app folder.
const GoOutputDir = ".selfhost/bin"

const goMaxReads = 200

type goFramework struct {
	module    *regexp.Regexp
	name      string
	readsPort *regexp.Regexp
}

var goFrameworks = []goFramework{
	// gin's Run() with no address listens on PORT.
	{regexp.MustCompile(`^github\.com/gin-gonic/gin$`), "Gin", regexp.MustCompile(`\.Run\(\s*\)`)},
	{regexp.MustCompile(`^github\.com/labstack/echo(/v\d+)?$`), "Echo", nil},
	{regexp.MustCompile(`^github\.com/gofiber/fiber(/v\d+)?$`), "Fiber", nil},
	{regexp.MustCompile(`^github\.com/go-chi/chi(/v\d+)?$`), "chi", nil},
	{regexp.MustCompile(`^github\.com/gorilla/mux$`), "Gorilla mux", nil},
}

var (
	goReadsPort   = regexp.MustCompile(`(Getenv|LookupEnv)\(\s*"PORT"\s*\)`)
	goPackageMain = regexp.MustCompile(`(?m)^\s*package\s+main\b`)
	goSkipped     = regexp.MustCompile(`(^|/)(vendor|testdata|examples?|_[^/]*|\.[^/]*)/`)
	goCmdDir      = regexp.MustCompile(`^cmd/[^/]+$`)
	goVersionText = regexp.MustCompile(`^(?:go)?(\d+)(?:\.(\d+))?(?:\.(\d+))?`)
	goMajorV      = regexp.MustCompile(`^v\d+$`)
	localeOrder   = collate.New(language.Und)
)

func goDirOf(file string) string {
	if i := strings.LastIndex(file, "/"); i >= 0 {
		return file[:i]
	}
	return "."
}

func goIsSource(file string) bool {
	return strings.HasSuffix(file, ".go") && !strings.HasSuffix(file, "_test.go") && !goSkipped.MatchString(file)
}

// goCandidateDirs is where main packages may be, best first: the root, cmd/<name>, the rest.
func goCandidateDirs(files []string) []string {
	seen := map[string]bool{}
	var dirs []string
	for _, f := range files {
		if d := goDirOf(f); goIsSource(f) && !seen[d] {
			seen[d] = true
			dirs = append(dirs, d)
		}
	}
	rank := func(d string) int {
		switch {
		case d == ".":
			return 0
		case goCmdDir.MatchString(d):
			return 1
		}
		return 2
	}
	sort.SliceStable(dirs, func(i, j int) bool {
		a, b := dirs[i], dirs[j]
		if rank(a) != rank(b) {
			return rank(a) < rank(b)
		}
		if da, db := len(strings.Split(a, "/")), len(strings.Split(b, "/")); da != db {
			return da < db
		}
		return localeOrder.CompareString(a, b) < 0
	})
	return dirs
}

type goMain struct{ dir, text string }

func goMainPackages(s *Snapshot) []goMain {
	var found []goMain
	reads := 0
	for _, dir := range goCandidateDirs(s.Files) {
		var text strings.Builder
		main := false
		for _, f := range s.Files {
			if !goIsSource(f) || goDirOf(f) != dir {
				continue
			}
			if reads >= goMaxReads {
				reads++
				break
			}
			reads++
			content, _ := s.ReadText(f)
			if !goPackageMain.MatchString(content) {
				break // one package per folder
			}
			main = true
			text.WriteString(content + "\n")
		}
		if main {
			found = append(found, goMain{dir, text.String()})
		}
	}
	return found
}

type goMod struct {
	module, goLine, toolchain string
	requires                  []string
}

var (
	goComment = regexp.MustCompile(`//.*$`)
	goSpaces  = regexp.MustCompile(`\s+`)
	goQuoted  = regexp.MustCompile("^\"(.*)\"$")
	goTicked  = regexp.MustCompile("^`(.*)`$")
)

func goUnquote(s string) string {
	return goTicked.ReplaceAllString(goQuoted.ReplaceAllString(s, "$1"), "$1")
}

// parseGoMod reads the directives that matter here; replace, exclude … are skipped.
func parseGoMod(text string) goMod {
	var mod goMod
	block := ""
	for _, raw := range regexp.MustCompile(`\r?\n`).Split(text, -1) {
		line := strings.TrimSpace(goComment.ReplaceAllString(raw, ""))
		if line == "" {
			continue
		}
		if block != "" {
			if line == ")" {
				block = ""
			} else if block == "require" {
				if path := goSpaces.Split(line, -1)[0]; path != "" {
					mod.requires = append(mod.requires, goUnquote(path))
				}
			}
			continue
		}
		parts := goSpaces.Split(line, -1)
		verb, rest := parts[0], parts[1:]
		if len(rest) > 0 && rest[0] == "(" {
			block = verb
			continue
		}
		if len(rest) == 0 || rest[0] == "" {
			continue
		}
		value := goUnquote(rest[0])
		if value == "" {
			continue
		}
		switch verb {
		case "module":
			mod.module = value
		case "go":
			mod.goLine = value
		case "toolchain":
			mod.toolchain = strings.TrimPrefix(value, "go")
		case "require":
			mod.requires = append(mod.requires, value)
		}
	}
	return mod
}

func goVersionParts(v string) ([3]int, bool) {
	m := goVersionText.FindStringSubmatch(strings.TrimSpace(v))
	if m == nil {
		return [3]int{}, false
	}
	var out [3]int
	for i := 0; i < 3; i++ {
		out[i], _ = strconv.Atoi(m[i+1])
	}
	return out, true
}

func compareGoVersions(a, b string) int {
	pa, _ := goVersionParts(a)
	pb, _ := goVersionParts(b)
	for i := 0; i < 3; i++ {
		if pa[i] != pb[i] {
			return pa[i] - pb[i]
		}
	}
	return 0
}

// minimumGo is the oldest Go the app accepts: the higher of its go and toolchain lines.
func minimumGo(mod goMod) string {
	best := ""
	for _, v := range []string{mod.goLine, mod.toolchain} {
		if _, ok := goVersionParts(v); v == "" || !ok {
			continue
		}
		if best == "" || compareGoVersions(v, best) >= 0 {
			best = v
		}
	}
	return best
}

// goBinaryName is the name `go build -o dir/` gives a main package.
func goBinaryName(modulePath, dir string) string {
	src := dir
	if dir == "." {
		src = modulePath
	}
	var parts []string
	for _, p := range strings.Split(src, "/") {
		if p != "" {
			parts = append(parts, p)
		}
	}
	name := ""
	if len(parts) > 0 {
		name = parts[len(parts)-1]
	}
	if dir == "." && goMajorV.MatchString(name) && len(parts) > 1 {
		name = parts[len(parts)-2]
	}
	if name == "" {
		return "app"
	}
	return name
}

func golangDetector(s *Snapshot) *Detection {
	if !s.Has("go.mod") {
		return nil
	}
	text, _ := s.ReadText("go.mod")
	mod := parseGoMod(text)
	mains := goMainPackages(s)
	modName := goBinaryName(mod.module, ".")
	var main *goMain
	for i := range mains {
		if mains[i].dir == "." {
			main = &mains[i]
			break
		}
	}
	if main == nil {
		for i := range mains {
			if goBinaryName(mod.module, mains[i].dir) == modName {
				main = &mains[i]
				break
			}
		}
	}
	if main == nil && len(mains) > 0 {
		main = &mains[0]
	}
	var framework *goFramework
	for i := range goFrameworks {
		for _, r := range mod.requires {
			if goFrameworks[i].module.MatchString(r) {
				framework = &goFrameworks[i]
				break
			}
		}
		if framework != nil {
			break
		}
	}
	minimum := minimumGo(mod)

	warnings := []string{}
	var start *contract.Step
	build := []contract.Step{}
	if main != nil {
		pkg := "."
		if main.dir != "." {
			pkg = "./" + main.dir
		}
		name := goBinaryName(mod.module, main.dir)
		build = append(build, contract.Step{Command: "go", Args: []string{"build", "-o", GoOutputDir + "/", pkg}})
		start = &contract.Step{Command: "./" + GoOutputDir + "/" + name, Args: []string{}}
		var others []string
		for i := range mains {
			if &mains[i] != main {
				others = append(others, "./"+mains[i].dir)
			}
		}
		if len(others) > 0 {
			warnings = append(warnings, "There are other programs here too ("+strings.Join(others, ", ")+"); this runs "+pkg+". Change the build command to run another.")
		}
		readsPort := goReadsPort.MatchString(main.text) || (framework != nil && framework.readsPort != nil && framework.readsPort.MatchString(main.text))
		if !readsPort {
			warnings = append(warnings, "Make sure the app listens on the port in the PORT setting.")
		}
	} else {
		warnings = append(warnings, "Couldn't find a main package to run. Set the build and start commands by hand.")
	}
	vendored := s.Has("vendor/modules.txt")
	install := []contract.Step{}
	if !vendored {
		install = append(install, contract.Step{Command: "go", Args: []string{"mod", "download"}})
	}
	what := "a Go app"
	if framework != nil {
		what = "a Go app using " + framework.name
	}
	explanation := []string{"This is " + what + "."}
	if vendored {
		explanation = append(explanation, "Its modules are already in the vendor folder.")
	} else {
		explanation = append(explanation, "Its modules are downloaded with go mod download.")
	}
	if minimum != "" {
		explanation = append(explanation, "It's built with the newest Go (the app needs Go "+minimum+" or newer).")
	} else {
		explanation = append(explanation, "It's built with the newest Go (go.mod doesn't name a version).")
	}
	if start != nil {
		explanation = append(explanation, "It's built into "+GoOutputDir+" and starts with: "+start.Command)
	}
	plan := contract.Plan{Detector: "go", Runtime: &contract.PlanRuntime{Name: "go", Version: minimum, Source: "managed"},
		Install: install, Build: build, Start: start, Workdir: ".", Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}},
		Env: envFromExamples(s, map[string]bool{"PORT": true}), Notes: explanation}
	if minimum == "" {
		yes := true
		plan.Runtime.Version, plan.Runtime.Flexible = "1", &yes
	}
	if start != nil {
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	switch {
	case start == nil:
		plan.Confidence = 0.3
	case framework != nil:
		plan.Confidence = 0.9
	default:
		plan.Confidence = 0.8
	}
	d := &Detection{Confidence: plan.Confidence, Specificity: 1, Plan: plan, Explanation: explanation, Warnings: warnings}
	if framework != nil {
		d.Specificity = 2
	}
	if mod.module != "" {
		d.SuggestedName = modName
	}
	return d
}

// envFromExamples is the settings an app's .env.example names, less those the engine provides.
func envFromExamples(s *Snapshot, managed map[string]bool) []contract.PlanEnvVar {
	out := []contract.PlanEnvVar{}
	for _, f := range EnvExampleFiles {
		if !s.Has(f) {
			continue
		}
		if text, ok := s.ReadText(f); ok && text != "" {
			for _, v := range ParseEnvExample(text) {
				if !managed[v.Key] {
					out = append(out, v)
				}
			}
		}
		break
	}
	return out
}
