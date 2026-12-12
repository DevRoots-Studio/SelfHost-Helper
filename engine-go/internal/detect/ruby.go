package detect

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Ruby apps (09-detection-pipeline, ADR-0043): gems installed with Bundler into the app's
// vendor/bundle; the Ruby version from .ruby-version, .tool-versions, the Gemfile or Gemfile.lock;
// presets for Rails, Jekyll, Rack apps (Sinatra, Roda, Hanami) and classic Sinatra.

// SupportedRubies are the Ruby minors with a managed build, newest first.
var SupportedRubies = []string{"3.4", "3.3"}

var (
	rubyManagedEnv = map[string]bool{"PORT": true, "HOST": true, "RAILS_LOG_TO_STDOUT": true}
	rubyScripts    = []string{"app.rb", "main.rb", "server.rb", "config.ru"}
	rubyEntryFiles = []string{"app.rb", "main.rb", "server.rb", "web.rb", "application.rb"}
	rubyServers    = []string{"puma", "webrick", "thin", "falcon", "unicorn"}

	lockSection    = regexp.MustCompile(`^\S`)
	lockDependency = regexp.MustCompile(`^ {2}([A-Za-z0-9_.-]+)`)
	lockSpec       = regexp.MustCompile(`^ {4}([A-Za-z0-9_.-]+) \(`)
	gemLine        = regexp.MustCompile(`(?m)^\s*gem\s*\(?\s*["']([A-Za-z0-9_.-]+)["']`)
	plainRuby      = regexp.MustCompile(`^(?:ruby-)?(\d+\.\d+(?:\.\d+)?)`)
	gemfileRuby    = regexp.MustCompile(`(?m)^\s*ruby\s*\(?\s*([^\r\n]+)`)
	rubyRequest    = regexp.MustCompile(`["'](=|~>|>=|>)?\s*(\d+\.\d+(?:\.\d+)?)`)
	rubyOpenRange  = regexp.MustCompile(`(?m)^\s*ruby\s*\(?\s*["'](>=|>)`)
	toolVersions   = regexp.MustCompile(`(?m)^ruby\s+(\S+)`)
	lockedRuby     = regexp.MustCompile(`(?m)^RUBY VERSION\s*\r?\n\s+ruby (\d+\.\d+\.\d+)`)
	rubyMinor      = regexp.MustCompile(`^\d+\.\d+`)
	requireSinatra = regexp.MustCompile(`require\s*\(?\s*["']sinatra["']`)
	newline        = regexp.MustCompile(`\r?\n`)
)

// gemsOf is the gems an app depends on: Gemfile.lock's specs and dependencies, and Gemfile lines.
func gemsOf(gemfile, lockfile string) map[string]bool {
	gems := map[string]bool{}
	section := ""
	for _, line := range newline.Split(lockfile, -1) {
		if lockfile == "" {
			break
		}
		if lockSection.MatchString(line) {
			section = strings.TrimSpace(line)
			continue
		}
		var m []string
		switch section {
		case "DEPENDENCIES":
			m = lockDependency.FindStringSubmatch(line)
		case "GEM", "PATH", "GIT":
			m = lockSpec.FindStringSubmatch(line)
		}
		if m != nil && m[1] != "" {
			gems[m[1]] = true
		}
	}
	for _, m := range gemLine.FindAllStringSubmatch(gemfile, -1) {
		gems[m[1]] = true
	}
	return gems
}

type rubyVersion struct{ version, source, exact string }

func plainRubyVersion(v string) string {
	if m := plainRuby.FindStringSubmatch(strings.TrimSpace(v)); m != nil {
		return m[1]
	}
	return ""
}

// resolveRubyVersion: .ruby-version, .tool-versions, the Gemfile, then Gemfile.lock; else the newest.
func resolveRubyVersion(versionFile, tools, gemfile, lockfile string) rubyVersion {
	gemVersion, gemExact, gemFile := "", false, false
	if gemfile != "" {
		if m := gemfileRuby.FindStringSubmatch(gemfile); m != nil && m[1] != "" {
			if strings.Contains(m[1], "file:") {
				gemFile = true
			} else if r := rubyRequest.FindStringSubmatch(m[1]); r != nil && r[2] != "" {
				gemVersion, gemExact = r[2], r[1] == "" || r[1] == "="
			}
		}
	}
	exact := ""
	if gemVersion != "" && gemExact && len(strings.Split(gemVersion, ".")) > 2 {
		exact = gemVersion
	}
	withExact := func(v rubyVersion) rubyVersion {
		pinned := exact
		if pinned == "" && gemFile && v.source == ".ruby-version" {
			pinned = v.version
		}
		if pinned != "" && len(strings.Split(pinned, ".")) > 2 {
			v.exact = pinned
		}
		return v
	}
	for _, line := range newline.Split(versionFile, -1) {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
			if file := plainRubyVersion(line); file != "" {
				return withExact(rubyVersion{version: file, source: ".ruby-version"})
			}
			break
		}
	}
	if m := toolVersions.FindStringSubmatch(tools); m != nil {
		if tool := plainRubyVersion(m[1]); tool != "" {
			return withExact(rubyVersion{version: tool, source: ".tool-versions"})
		}
	}
	if gemVersion != "" && !rubyOpenRange.MatchString(gemfile) {
		return withExact(rubyVersion{version: gemVersion, source: "Gemfile"})
	}
	if m := lockedRuby.FindStringSubmatch(lockfile); m != nil {
		return rubyVersion{version: m[1], source: "Gemfile.lock"}
	}
	return rubyVersion{version: SupportedRubies[0], source: "default"}
}

type rubyContext struct {
	s       *Snapshot
	gems    map[string]bool
	bundled bool
}

// exec is `bundle exec <command>` with a Gemfile; the command itself without one.
func (c *rubyContext) exec(command string, args ...string) *contract.Step {
	if c.bundled {
		return &contract.Step{Command: "bundle", Args: append([]string{"exec", command}, args...)}
	}
	return &contract.Step{Command: command, Args: args}
}

func (c *rubyContext) hasServer() bool {
	for _, s := range rubyServers {
		if c.gems[s] {
			return true
		}
	}
	return false
}

const rubyNoServer = "Add a web server gem (puma, or webrick) to the Gemfile if it doesn't start."

type rubyPlan struct {
	what         string
	start        *contract.Step
	build        []contract.Step
	staticOutput string
	env          []contract.PlanEnvVar
	warnings     []string
}

type rubyFramework struct {
	matches func(*rubyContext) bool
	plan    func(*rubyContext) rubyPlan
}

var rubyFrameworks = []rubyFramework{
	{func(c *rubyContext) bool {
		return (c.gems["rails"] || c.gems["railties"]) && c.s.Has("config/application.rb")
	}, func(c *rubyContext) rubyPlan {
		build := []contract.Step{}
		if c.s.Has("config/database.yml") {
			build = append(build, *c.exec("rails", "db:prepare"))
		}
		def, desc := "development", "production needs SECRET_KEY_BASE (or the master key) and precompiled assets"
		return rubyPlan{what: "a Rails app", build: build, start: c.exec("rails", "server", "-b", pyHost, "-p", pyPort),
			env:      []contract.PlanEnvVar{{Key: "RAILS_ENV", Default: &def, Description: &desc}},
			warnings: []string{"It runs in Rails' development mode, which works without secrets. Set RAILS_ENV to production (with SECRET_KEY_BASE) for real use."}}
	}},
	{func(c *rubyContext) bool { return c.gems["jekyll"] && c.s.Has("_config.yml") }, func(c *rubyContext) rubyPlan {
		return rubyPlan{what: "a Jekyll site", build: []contract.Step{*c.exec("jekyll", "build")}, staticOutput: "_site"}
	}},
	{func(c *rubyContext) bool { return c.s.Has("config.ru") }, func(c *rubyContext) rubyPlan {
		what := "a Rack app"
		switch {
		case c.gems["sinatra"]:
			what = "a Sinatra app"
		case c.gems["roda"]:
			what = "a Roda app"
		case c.gems["hanami"]:
			what = "a Hanami app"
		}
		if c.gems["puma"] {
			return rubyPlan{what: what, start: c.exec("puma", "--bind", "tcp://"+pyHost+":"+pyPort, "config.ru")}
		}
		var warnings []string
		if !c.gems["rackup"] && c.bundled {
			warnings = append(warnings, "Rack 3 apps need the rackup gem in the Gemfile to start this way.")
		}
		if !c.hasServer() {
			warnings = append(warnings, rubyNoServer)
		}
		return rubyPlan{what: what, start: c.exec("rackup", "--host", pyHost, "--port", pyPort, "config.ru"), warnings: warnings}
	}},
	// Classic Sinatra: require "sinatra" and routes in one file, which serves itself.
	{func(c *rubyContext) bool { return c.gems["sinatra"] }, func(c *rubyContext) rubyPlan {
		for _, file := range rubyEntryFiles {
			if !c.s.Has(file) {
				continue
			}
			if text, _ := c.s.ReadText(file); requireSinatra.MatchString(text) {
				var warnings []string
				if !c.hasServer() {
					warnings = []string{rubyNoServer}
				}
				return rubyPlan{what: "a Sinatra app", start: c.exec("ruby", file, "-o", pyHost, "-p", pyPort), warnings: warnings}
			}
		}
		return rubyPlan{what: "a Sinatra app", warnings: []string{"Couldn't find the file that starts it. Set the start command by hand."}}
	}},
}

func rubyDetector(s *Snapshot) *Detection {
	bundled := s.Has("Gemfile")
	if !bundled && !anyFile(s, rubyScripts) {
		return nil
	}
	var gemfile, lockfile *string
	if bundled {
		if t, ok := s.ReadText("Gemfile"); ok {
			gemfile = &t
		}
	}
	if s.Has("Gemfile.lock") {
		if t, ok := s.ReadText("Gemfile.lock"); ok {
			lockfile = &t
		}
	}
	c := &rubyContext{s: s, gems: gemsOf(deref(gemfile), deref(lockfile)), bundled: bundled}
	var framework *rubyFramework
	for i := range rubyFrameworks {
		if rubyFrameworks[i].matches(c) {
			framework = &rubyFrameworks[i]
			break
		}
	}
	var fw rubyPlan
	if framework != nil {
		fw = framework.plan(c)
	} else {
		fw = rubyPlan{what: "a Ruby app"}
		for _, f := range rubyEntryFiles {
			if s.Has(f) {
				fw.start = c.exec("ruby", f)
				break
			}
		}
		if fw.start == nil {
			fw.warnings = []string{"Couldn't find how to start it. Add an app.rb, or set the start command by hand."}
		}
	}
	versionFile, _ := s.ReadText(".ruby-version")
	tools, _ := s.ReadText(".tool-versions")
	ruby := resolveRubyVersion(versionFile, tools, deref(gemfile), deref(lockfile))
	minor := ruby.version
	if m := rubyMinor.FindString(ruby.version); m != "" {
		minor = m
	}

	explanation := []string{"This is " + fw.what + "."}
	if bundled {
		explanation = append(explanation, "Its gems are installed with Bundler into a vendor/bundle folder inside the app.")
	}
	if ruby.source == "default" {
		explanation = append(explanation, "It runs on Ruby "+ruby.version+" (the app doesn't ask for a version).")
	} else {
		explanation = append(explanation, "It runs on Ruby "+ruby.version+" (from "+ruby.source+").")
	}
	switch {
	case fw.staticOutput != "":
		explanation = append(explanation, `After the build, the files in "`+fw.staticOutput+`" are served as a website.`)
	case fw.start != nil:
		explanation = append(explanation, "It starts with: "+strings.Join(append([]string{fw.start.Command}, fw.start.Args...), " "))
	}

	warnings := append([]string{}, fw.warnings...)
	if bundled && lockfile == nil {
		warnings = append(warnings, "There's no Gemfile.lock, so installs may pick newer gem versions.")
	}
	supported := false
	for _, v := range SupportedRubies {
		supported = supported || v == minor
	}
	if !supported {
		warnings = append(warnings, "Ruby "+minor+" can't be downloaded here (only "+strings.Join(SupportedRubies, " and ")+"). It runs on a Ruby "+minor+" already on this computer, or in Docker.")
	} else if ruby.exact != "" {
		warnings = append(warnings, "The Gemfile asks for exactly Ruby "+ruby.exact+". If Bundler refuses the one here, run it in Docker, which uses that exact version.")
	}
	if fw.start != nil && fw.staticOutput == "" && !usesPlaceholders(fw.start.Args) {
		warnings = append(warnings, "Make sure the app listens on the port in the PORT setting.")
	}

	runnable := fw.start != nil || fw.staticOutput != ""
	taken := map[string]bool{}
	for k := range rubyManagedEnv {
		taken[k] = true
	}
	env := append([]contract.PlanEnvVar{}, fw.env...)
	for _, v := range fw.env {
		taken[v.Key] = true
	}
	env = append(env, envFromExamples(s, taken)...)
	build := fw.build
	if build == nil {
		build = []contract.Step{}
	}
	plan := contract.Plan{Detector: "ruby", Runtime: &contract.PlanRuntime{Name: "ruby", Version: ruby.version, Source: "managed"},
		Install: []contract.Step{}, Build: build, Workdir: ".", Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}}, Env: env, Notes: explanation}
	if ruby.source == "default" {
		yes := true
		plan.Runtime.Flexible = &yes
	}
	if bundled {
		pm := "bundler"
		plan.PackageManager = &pm
		plan.Install = []contract.Step{{Command: "bundle", Args: []string{"install"}}}
	}
	if fw.staticOutput != "" {
		out := fw.staticOutput
		plan.StaticOutput, plan.Ports = &out, []contract.PlanPort{}
	} else if fw.start != nil {
		plan.Start = fw.start
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	// Below Node at equal footing: a JS app with a Gemfile for its tooling stays a JS app.
	switch {
	case !runnable:
		plan.Confidence = 0.3
	case !bundled:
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
	return d
}
