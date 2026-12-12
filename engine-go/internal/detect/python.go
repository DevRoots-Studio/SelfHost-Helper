package detect

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Python apps (09-detection-pipeline, ADR-0037): dependencies from uv.lock, a Poetry or Pipenv
// lock, requirements.txt or pyproject.toml, installed with uv into the app's .venv; the Python
// version from .python-version or requires-python; presets for Django, FastAPI, Flask and
// Streamlit. The TypeScript engine's rules, kept in step by the fixture test.

// SupportedPythons are the versions a plan may pick, newest first.
var SupportedPythons = []string{"3.13", "3.12", "3.11", "3.10"}

var (
	pyMinor    = regexp.MustCompile(`^(\d+)\.(\d+)`)
	pyClause   = regexp.MustCompile(`^(~=|==|!=|>=|<=|>|<)\s*([\d.*]+)$`)
	pyPinned   = regexp.MustCompile(`^(?:cpython-)?(\d+\.\d+(?:\.\d+)?)$`)
	starSuffix = regexp.MustCompile(`\.\*$`)
)

func pyCmp(a, b string) int {
	parts := func(v string) (int, int) {
		m := pyMinor.FindStringSubmatch(v)
		if m == nil {
			return 0, 0
		}
		x, _ := strconv.Atoi(m[1])
		y, _ := strconv.Atoi(m[2])
		return x, y
	}
	am, an := parts(a)
	bm, bn := parts(b)
	if am != bm {
		return am - bm
	}
	return an - bn
}

// pySatisfies reports whether a version ("3.12") meets one PEP 440 clause (">=3.10", "~=3.11").
func pySatisfies(version, clause string) bool {
	m := pyClause.FindStringSubmatch(strings.TrimSpace(clause))
	if m == nil {
		return true // unknown form: don't rule anything out
	}
	op, bound := m[1], starSuffix.ReplaceAllString(m[2], "")
	c := pyCmp(version, bound)
	switch op {
	case ">=":
		return c >= 0
	case ">":
		if len(strings.Split(bound, ".")) > 2 {
			return c >= 0
		}
		return c > 0
	case "<=":
		return c <= 0
	case "<":
		return c < 0
	case "==":
		return c == 0
	case "!=":
		return c != 0
	case "~=":
		parts := strings.Split(bound, ".")
		if len(parts) > 2 {
			return c == 0
		}
		vm := pyMinor.FindStringSubmatch(version)
		return c >= 0 && vm != nil && vm[1] == parts[0]
	}
	return true
}

func pickForRange(r string) string {
	var clauses []string
	for _, c := range strings.Split(r, ",") {
		if strings.TrimSpace(c) != "" {
			clauses = append(clauses, c)
		}
	}
	for _, v := range SupportedPythons {
		ok := true
		for _, c := range clauses {
			ok = ok && pySatisfies(v, c)
		}
		if ok {
			return v
		}
	}
	return ""
}

// resolvePython is the Python version: .python-version, then requires-python, else the newest.
func resolvePython(versionFile string, requires any) (version, source string) {
	for _, line := range regexp.MustCompile(`\r?\n`).Split(versionFile, -1) {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if m := pyPinned.FindStringSubmatch(line); m != nil {
			return m[1], ".python-version"
		}
		break
	}
	if r, ok := requires.(string); ok {
		if v := pickForRange(r); v != "" {
			return v, "requires-python"
		}
	}
	return SupportedPythons[0], "default"
}

type pyDep struct {
	name   string
	extras []string
}

var (
	reqComment = regexp.MustCompile(`\s#.*$`)
	reqName    = regexp.MustCompile(`^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[([^\]]*)\])?`)
)

// parseRequirement is one PEP 508 requirement ("fastapi[standard]>=0.110; ...").
func parseRequirement(line string) (pyDep, bool) {
	text := strings.TrimSpace(reqComment.ReplaceAllString(line, ""))
	if text == "" || strings.HasPrefix(text, "#") || strings.HasPrefix(text, "-") {
		return pyDep{}, false
	}
	m := reqName.FindStringSubmatch(text)
	if m == nil {
		return pyDep{}, false
	}
	var extras []string
	for _, e := range strings.Split(m[2], ",") {
		if e = normalizeName(e); e != "" {
			extras = append(extras, e)
		}
	}
	return pyDep{normalizeName(m[1]), extras}, true
}

// pyDependencies is everything the app depends on, from whichever manifests it has.
func pyDependencies(requirements string, pyproject, pipfile *tomlDoc) []pyDep {
	var out []pyDep
	for _, line := range regexp.MustCompile(`\r?\n`).Split(requirements, -1) {
		if d, ok := parseRequirement(line); ok {
			out = append(out, d)
		}
	}
	if list, ok := asList(pyproject.get("project", "dependencies")); ok {
		for _, d := range list {
			if s, ok := d.(string); ok {
				if dep, ok := parseRequirement(s); ok {
					out = append(out, dep)
				}
			}
		}
	}
	for _, t := range []struct {
		doc  *tomlDoc
		path []string
	}{{pyproject, []string{"tool", "poetry", "dependencies"}}, {pipfile, []string{"packages"}}} {
		table, ok := asTable(t.doc.get(t.path...))
		if !ok {
			continue
		}
		for _, name := range t.doc.order(t.path...) {
			if normalizeName(name) == "python" {
				continue
			}
			var extras []string
			if spec, ok := asTable(table[name]); ok {
				for _, e := range stringList(spec["extras"]) {
					extras = append(extras, normalizeName(e))
				}
			}
			out = append(out, pyDep{normalizeName(name), extras})
		}
	}
	return out
}

type pyInstaller struct {
	what     string
	steps    []contract.Step
	warnings []string
}

func uvStep(args ...string) contract.Step { return contract.Step{Command: "uv", Args: args} }

const (
	specsPerStep = 100 // a step takes at most 200 arguments, a plan 20 steps
	maxLockSteps = 12
)

func pinnedSteps(specs, flags []string) []contract.Step {
	var steps []contract.Step
	for i := 0; i < len(specs); i += specsPerStep {
		end := min(i+specsPerStep, len(specs))
		steps = append(steps, uvStep(append(append([]string{"pip", "install"}, flags...), specs[i:end]...)...))
	}
	if len(steps) > maxLockSteps {
		return nil
	}
	return steps
}

func installsProject(pyproject *tomlDoc) bool {
	if pyproject == nil || !pyproject.has("build-system") {
		return false
	}
	return pyproject.get("tool", "poetry", "package-mode") != false
}

// pyInstallerFor is how the app is installed into .venv: a uv lockfile exactly; then Poetry
// and Pipenv lockfiles' pins (ADR-0047); else requirements.txt, then pyproject.toml.
func pyInstallerFor(s *Snapshot, pyproject, pipfile *tomlDoc, poetryLock, pipfileLock *string) pyInstaller {
	venv := uvStep("venv", "--allow-existing", ".venv")
	var warnings []string
	if s.Has("uv.lock") && pyproject != nil {
		return pyInstaller{"uv (from uv.lock)", []contract.Step{uvStep("sync", "--frozen", "--no-dev")}, warnings}
	}
	type locked struct {
		file   string
		result lockResult
	}
	var locks []locked
	if poetryLock != nil {
		locks = append(locks, locked{"poetry.lock", parsePoetryLock(*poetryLock, pyproject.get("tool", "poetry", "dependencies"))})
	}
	if pipfileLock != nil {
		locks = append(locks, locked{"Pipfile.lock", parsePipfileLock(*pipfileLock)})
	}
	for _, l := range locks {
		if !l.result.ok {
			warnings = append(warnings, l.file+" isn't used: "+l.result.reason+".")
			continue
		}
		pins := pinnedSteps(l.result.specs, []string{"--no-deps"})
		if pins == nil {
			warnings = append(warnings, l.file+" isn't used: it lists too many packages ("+strconv.Itoa(len(l.result.specs))+").")
			continue
		}
		steps := append([]contract.Step{venv}, pins...)
		if l.file == "poetry.lock" && installsProject(pyproject) {
			steps = append(steps, uvStep("pip", "install", "--no-deps", "."))
		}
		if s.Has("requirements.txt") {
			warnings = append(warnings, "requirements.txt isn't used; "+l.file+" is.")
		}
		return pyInstaller{"uv (the exact versions in " + l.file + ")", steps,
			append(warnings, "Package hashes in the lockfile aren't checked; the versions are exact.")}
	}
	if s.Has("requirements.txt") {
		if s.Has("Pipfile") {
			warnings = append(warnings, "The Pipfile isn't used; requirements.txt is.")
		}
		return pyInstaller{"uv (from requirements.txt)", []contract.Step{venv, uvStep("pip", "install", "-r", "requirements.txt")}, warnings}
	}
	if pyproject != nil {
		_, pep621 := asList(pyproject.get("project", "dependencies"))
		step := uvStep("pip", "install", ".")
		if pep621 || !pyproject.has("build-system") {
			step = uvStep("pip", "install", "-r", "pyproject.toml")
		}
		return pyInstaller{"uv (from pyproject.toml)", []contract.Step{venv, step},
			append(warnings, "There's no lockfile, so installs may pick newer package versions.")}
	}
	if s.Has("Pipfile") {
		var pins []contract.Step
		if pipfile != nil {
			if specs, ok := pipfileRequirements(pipfile); ok && len(specs) > 0 {
				pins = pinnedSteps(specs, nil)
			}
		}
		if pins != nil {
			return pyInstaller{"uv (from Pipfile)", append([]contract.Step{venv}, pins...),
				append(warnings, "There's no Pipfile.lock, so installs may pick newer package versions.")}
		}
		return pyInstaller{"uv", []contract.Step{venv}, append(warnings,
			"The Pipfile couldn't be used. Run `pipenv lock`, or export it (pipenv requirements > requirements.txt).")}
	}
	return pyInstaller{"uv", []contract.Step{venv}, append(warnings,
		"There's no requirements.txt or pyproject.toml, so no packages are installed.")}
}

// --- frameworks ---------------------------------------------------------------------------

type pyContext struct {
	s       *Snapshot
	deps    map[string]pyDep
	scripts []string
}

func (c *pyContext) has(name string) bool { _, ok := c.deps[name]; return ok }

func (c *pyContext) read(file string) string {
	text, _ := c.s.ReadText(file)
	return text
}

type pyPlan struct {
	what          string
	start         *contract.Step
	extraPackages []string
	warnings      []string
}

var pyEntryFiles = []string{"main.py", "app.py", "server.py", "api.py", "wsgi.py", "asgi.py",
	"app/main.py", "src/main.py", "src/app.py", "app/__init__.py"}

// moduleOf: "app/main.py" → "app.main"; "app/__init__.py" → "app"; "src/main.py" → "main" in src.
func moduleOf(file string) (module, dir string) {
	rel := strings.TrimSuffix(file, ".py")
	if strings.HasPrefix(rel, "src/") {
		dir, rel = "src", rel[4:]
	}
	return strings.ReplaceAll(strings.TrimSuffix(rel, "/__init__"), "/", "."), dir
}

// findApp finds `<name> = <Factory>(` in the entry files, or the first entry file, guessing "app".
func (c *pyContext) findApp(factory *regexp.Regexp) (file, variable string, found, any bool) {
	var first string
	for _, f := range pyEntryFiles {
		if !c.s.Has(f) {
			continue
		}
		if first == "" {
			first = f
		}
		if text := c.read(f); text != "" {
			if m := factory.FindStringSubmatch(text); m != nil && m[1] != "" {
				return f, m[1], true, true
			}
		}
	}
	if first == "" {
		return "", "", false, false
	}
	return first, "app", false, true
}

const (
	pyHost = "${HOST}"
	pyPort = "${PORT}"
)

func pyStep(command string, args ...string) *contract.Step {
	if args == nil {
		args = []string{}
	}
	return &contract.Step{Command: command, Args: args}
}

func asgiPlan(name string, factory *regexp.Regexp) func(*pyContext) pyPlan {
	return func(c *pyContext) pyPlan {
		file, variable, found, any := c.findApp(factory)
		if !any {
			return pyPlan{what: "a " + name + " app", warnings: []string{"Couldn't find the " + name + " app. Set the start command by hand."}}
		}
		module, dir := moduleOf(file)
		uvicorn := c.has("uvicorn")
		if !uvicorn {
			for _, e := range c.deps["fastapi"].extras {
				uvicorn = uvicorn || e == "standard" || e == "all"
			}
		}
		target := module + ":" + variable
		p := pyPlan{what: "a " + name + " app", warnings: []string{}}
		if uvicorn || !c.has("hypercorn") {
			args := []string{target, "--host", pyHost, "--port", pyPort}
			if dir != "" {
				args = append(args, "--app-dir", dir)
			}
			p.start = pyStep("uvicorn", args...)
			if !uvicorn {
				p.extraPackages = []string{"uvicorn"}
			}
		} else {
			args := []string{target, "--bind", pyHost + ":" + pyPort}
			if dir != "" {
				args = append(args, "--root-path", dir)
			}
			p.start = pyStep("hypercorn", args...)
		}
		if !found {
			p.warnings = []string{`Guessed the app is "` + target + `". Check the start command if it doesn't start.`}
		}
		return p
	}
}

var djangoWarnings = []string{"Remember to allow the app's address in ALLOWED_HOSTS, and to run migrations if it has a database."}

var (
	djangoSettings = regexp.MustCompile(`DJANGO_SETTINGS_MODULE["']\s*,\s*["']([\w.]+)\.settings["']`)
	topWsgi        = regexp.MustCompile(`^[\w]+/wsgi\.py$`)
	topInit        = regexp.MustCompile(`^[\w]+/__init__\.py$`)
	topPy          = regexp.MustCompile(`^[\w-]+\.py$`)
	createApp      = regexp.MustCompile(`(?m)^def create_app\(`)
)

func (c *pyContext) djangoProject() string {
	if m := djangoSettings.FindStringSubmatch(c.read("manage.py")); m != nil && c.s.Has(strings.ReplaceAll(m[1], ".", "/")+"/wsgi.py") {
		return m[1]
	}
	for _, f := range c.s.Files {
		if topWsgi.MatchString(f) {
			return strings.Split(f, "/")[0]
		}
	}
	return ""
}

type pyFramework struct {
	matches func(*pyContext) bool
	plan    func(*pyContext) pyPlan
}

var pyFrameworks = []pyFramework{
	{func(c *pyContext) bool { return c.has("django") && c.s.Has("manage.py") }, func(c *pyContext) pyPlan {
		if project := c.djangoProject(); project != "" && c.has("gunicorn") {
			return pyPlan{what: "a Django app", start: pyStep("gunicorn", project+".wsgi", "--bind", pyHost+":"+pyPort), warnings: djangoWarnings}
		}
		return pyPlan{what: "a Django app", start: pyStep("python", "manage.py", "runserver", pyHost+":"+pyPort, "--noreload"),
			warnings: append(append([]string{}, djangoWarnings...), "It runs on Django's development server. Add gunicorn to the requirements for a production server.")}
	}},
	{func(c *pyContext) bool { return c.has("streamlit") }, func(c *pyContext) pyPlan {
		file := ""
		for _, f := range []string{"streamlit_app.py", "app.py", "main.py", "Home.py"} {
			if c.s.Has(f) {
				file = f
				break
			}
		}
		if file == "" {
			file = c.firstImporting("streamlit")
		}
		if file == "" {
			return pyPlan{what: "a Streamlit app", warnings: []string{"Couldn't find the Streamlit script. Set the start command by hand."}}
		}
		return pyPlan{what: "a Streamlit app", start: pyStep("streamlit", "run", file, "--server.address", pyHost, "--server.port", pyPort, "--server.headless", "true")}
	}},
	{func(c *pyContext) bool { return c.has("fastapi") }, asgiPlan("FastAPI", regexp.MustCompile(`(?m)^(\w+)\s*(?::\s*\w+\s*)?=\s*FastAPI\(`))},
	{func(c *pyContext) bool { return c.has("starlette") }, asgiPlan("Starlette", regexp.MustCompile(`(?m)^(\w+)\s*(?::\s*\w+\s*)?=\s*Starlette\(`))},
	{func(c *pyContext) bool { return c.has("flask") }, func(c *pyContext) pyPlan {
		target := ""
		if file, variable, _, any := c.findApp(regexp.MustCompile(`(?m)^(\w+)\s*(?::\s*\w+\s*)?=\s*Flask\(`)); any {
			module, _ := moduleOf(file)
			target = module + ":" + variable
		} else if factory := c.findFactory(); factory != "" {
			module, _ := moduleOf(factory)
			target = module + ":create_app()"
		}
		if target == "" {
			return pyPlan{what: "a Flask app", warnings: []string{"Couldn't find the Flask app. Set the start command by hand."}}
		}
		if c.has("gunicorn") {
			return pyPlan{what: "a Flask app", start: pyStep("gunicorn", target, "--bind", pyHost+":"+pyPort)}
		}
		return pyPlan{what: "a Flask app", start: pyStep("flask", "--app", target, "run", "--host", pyHost, "--port", pyPort),
			warnings: []string{"It runs on Flask's development server. Add gunicorn to the requirements for a production server."}}
	}},
}

func (c *pyContext) findFactory() string {
	seen := map[string]bool{}
	candidates := append([]string{}, pyEntryFiles...)
	for _, f := range c.s.Files {
		if topInit.MatchString(f) {
			candidates = append(candidates, f)
		}
	}
	for _, f := range candidates {
		if seen[f] || !c.s.Has(f) {
			continue
		}
		seen[f] = true
		if createApp.MatchString(c.read(f)) {
			return f
		}
	}
	return ""
}

func (c *pyContext) firstImporting(module string) string {
	pattern := regexp.MustCompile(`(?m)^\s*(import|from)\s+` + module + `\b`)
	for _, f := range c.s.Files { // already sorted
		if topPy.MatchString(f) && pattern.MatchString(c.read(f)) {
			return f
		}
	}
	return ""
}

// genericStart is, with no known framework, a [project.scripts] command, else the entry script.
func (c *pyContext) genericStart() *contract.Step {
	if len(c.scripts) > 0 {
		return pyStep(c.scripts[0])
	}
	for _, f := range []string{"main.py", "app.py", "server.py", "run.py", "__main__.py"} {
		if c.s.Has(f) {
			return pyStep("python", f)
		}
	}
	return nil
}

// --- the detector -------------------------------------------------------------------------

var (
	pyManagedEnv   = map[string]bool{"PORT": true, "HOST": true, "PYTHONUNBUFFERED": true}
	pyManifests    = []string{"pyproject.toml", "requirements.txt", "Pipfile", "Pipfile.lock", "poetry.lock", "uv.lock", "setup.py"}
	pyEntryScripts = []string{"main.py", "app.py", "manage.py"}
	// pyBotLibraries are chat bot libraries: an app on one of these has no web port.
	pyBotLibraries = []string{"discord-py", "py-cord", "nextcord", "python-telegram-bot", "aiogram", "pytelegrambotapi", "slack-bolt"}
)

func usesPlaceholders(args []string) bool {
	for _, a := range args {
		if strings.Contains(a, "${PORT}") || strings.Contains(a, "${HOST}") {
			return true
		}
	}
	return false
}

func anyFile(s *Snapshot, files []string) bool {
	for _, f := range files {
		if s.Has(f) {
			return true
		}
	}
	return false
}

func readOptional(s *Snapshot, rel string) *string {
	if !s.Has(rel) {
		return nil
	}
	text, ok := s.ReadText(rel)
	if !ok {
		return nil
	}
	return &text
}

func pythonDetector(s *Snapshot) *Detection {
	manifest := anyFile(s, pyManifests)
	if !manifest && !anyFile(s, pyEntryScripts) {
		return nil
	}
	var pyproject, pipfile *tomlDoc
	if s.Has("pyproject.toml") {
		pyproject, _ = s.readTOML("pyproject.toml")
	}
	if s.Has("Pipfile") {
		pipfile, _ = s.readTOML("Pipfile")
	}
	requirements := ""
	if r := readOptional(s, "requirements.txt"); r != nil {
		requirements = *r
	}
	deps := map[string]pyDep{}
	for _, d := range pyDependencies(requirements, pyproject, pipfile) {
		if _, ok := deps[d.name]; !ok {
			deps[d.name] = d
		}
	}
	var scripts []string
	if _, ok := asTable(pyproject.get("project", "scripts")); ok {
		scripts = pyproject.order("project", "scripts")
	}
	c := &pyContext{s: s, deps: deps, scripts: scripts}
	var framework *pyFramework
	for i := range pyFrameworks {
		if pyFrameworks[i].matches(c) {
			framework = &pyFrameworks[i]
			break
		}
	}
	var fw pyPlan
	if framework != nil {
		fw = framework.plan(c)
	} else {
		fw = pyPlan{what: "a Python app", start: c.genericStart(), warnings: []string{}}
		if fw.start == nil {
			fw.warnings = []string{"Couldn't find how to start it. Add a main.py, or set the start command by hand."}
		}
	}

	versionFile, _ := s.ReadText(".python-version")
	var requires any
	if v := pyproject.get("project", "requires-python"); v != nil {
		requires = v
	} else if r, ok := poetryPythonRange(pyproject.get("tool", "poetry", "dependencies", "python")); ok {
		requires = r
	} else if r, ok := pipfilePythonRange(pipfile.get("requires")); ok {
		requires = r
	}
	version, source := resolvePython(versionFile, requires)
	installer := pyInstallerFor(s, pyproject, pipfile, readOptional(s, "poetry.lock"), readOptional(s, "Pipfile.lock"))
	install := append([]contract.Step{}, installer.steps...)
	if len(fw.extraPackages) > 0 {
		install = append(install, uvStep(append([]string{"pip", "install"}, fw.extraPackages...)...))
	}

	explanation := []string{"This is " + fw.what + ".", "Its packages are installed with " + installer.what + " into a .venv folder inside the app."}
	if source == "default" {
		explanation = append(explanation, "It runs on Python "+version+" (the app doesn't ask for a version).")
	} else {
		explanation = append(explanation, "It runs on Python "+version+" (from "+source+").")
	}
	if fw.start != nil {
		explanation = append(explanation, "It starts with: "+strings.Join(append([]string{fw.start.Command}, fw.start.Args...), " "))
	}
	bot := false
	if framework == nil {
		for _, name := range pyBotLibraries {
			bot = bot || c.has(name)
		}
	}
	if bot {
		explanation = append(explanation, "It's a bot: it talks to its chat service and has no web page, so it runs in the background.")
	}
	warnings := append(append([]string{}, installer.warnings...), fw.warnings...)
	if fw.start != nil && !bot && !usesPlaceholders(fw.start.Args) {
		warnings = append(warnings, "Make sure the app listens on the port in the PORT setting.")
	}

	pm := "uv"
	plan := contract.Plan{Detector: "python", Runtime: &contract.PlanRuntime{Name: "python", Version: version, Source: "managed"},
		PackageManager: &pm, Install: install, Build: []contract.Step{}, Start: fw.start, Workdir: ".",
		Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}}, Env: pyEnv(s), Notes: explanation}
	if source == "default" {
		yes := true
		plan.Runtime.Flexible = &yes
	}
	if bot {
		plan.Ports = []contract.PlanPort{}
	}
	if fw.start != nil && !bot {
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	switch {
	case fw.start == nil:
		plan.Confidence = 0.3
	case !manifest:
		plan.Confidence = 0.5
	case framework != nil:
		plan.Confidence = 0.9
	default:
		plan.Confidence = 0.75
	}
	d := &Detection{Confidence: plan.Confidence, Specificity: 1, Plan: plan, Explanation: explanation, Warnings: warnings}
	if framework != nil {
		d.Specificity = 2
	}
	name := pyproject.get("project", "name")
	if name == nil {
		name = pyproject.get("tool", "poetry", "name")
	}
	if n, ok := name.(string); ok && strings.TrimSpace(n) != "" {
		d.SuggestedName = strings.TrimSpace(n)
	}
	return d
}

func pyEnv(s *Snapshot) []contract.PlanEnvVar {
	out := []contract.PlanEnvVar{}
	for _, f := range EnvExampleFiles {
		if !s.Has(f) {
			continue
		}
		if text, ok := s.ReadText(f); ok && text != "" {
			for _, v := range ParseEnvExample(text) {
				if !pyManagedEnv[v.Key] {
					out = append(out, v)
				}
			}
		}
		break
	}
	return out
}
