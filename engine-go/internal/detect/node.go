package detect

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/Masterminds/semver/v3"
)

type packageJSON struct {
	Name            any            `json:"name"`
	Main            any            `json:"main"`
	Scripts         map[string]any `json:"scripts"`
	Dependencies    map[string]any `json:"dependencies"`
	DevDependencies map[string]any `json:"devDependencies"`
	Engines         map[string]any `json:"engines"`
	PackageManager  any            `json:"packageManager"`
	Workspaces      any            `json:"workspaces"`
}

// --- package manager -------------------------------------------------------------------------

type packageManager struct {
	name, version, lockfile string
}

var lockfiles = [][2]string{
	{"pnpm-lock.yaml", "pnpm"}, {"bun.lock", "bun"}, {"bun.lockb", "bun"},
	{"yarn.lock", "yarn"}, {"package-lock.json", "npm"}, {"npm-shrinkwrap.json", "npm"},
}

var pmField = regexp.MustCompile(`^(npm|pnpm|yarn|bun)@(\d[^+\s]*)`)

// detectPackageManager: `packageManager` (Corepack) wins, then the lockfile, then npm.
func detectPackageManager(s *Snapshot, field any) packageManager {
	if str, ok := field.(string); ok {
		if m := pmField.FindStringSubmatch(str); m != nil {
			pm := packageManager{name: m[1], version: m[2]}
			for _, l := range lockfiles {
				if l[1] == pm.name && s.Has(l[0]) {
					pm.lockfile = l[0]
					break
				}
			}
			return pm
		}
	}
	for _, l := range lockfiles {
		if s.Has(l[0]) {
			return packageManager{name: l[1], lockfile: l[0]}
		}
	}
	return packageManager{name: "npm"}
}

func step(command string, args ...string) contract.Step {
	if args == nil {
		args = []string{}
	}
	return contract.Step{Command: command, Args: args}
}

func installStep(pm packageManager, s *Snapshot) contract.Step {
	locked := pm.lockfile != ""
	switch pm.name {
	case "pnpm", "bun":
		if locked {
			return step(pm.name, "install", "--frozen-lockfile")
		}
		return step(pm.name, "install")
	case "yarn":
		if !locked {
			return step("yarn", "install")
		}
		major := 1
		if pm.version != "" {
			major, _ = strconv.Atoi(strings.SplitN(pm.version, ".", 2)[0])
		}
		if s.Has(".yarnrc.yml") || major >= 2 {
			return step("yarn", "install", "--immutable")
		}
		return step("yarn", "install", "--frozen-lockfile")
	default:
		if locked {
			return step("npm", "ci")
		}
		return step("npm", "install")
	}
}

func runScript(pm packageManager, script string) contract.Step { return step(pm.name, "run", script) }

// --- node version ----------------------------------------------------------------------------

// DefaultNodeMajor is used when the app doesn't say (the current Active LTS).
const DefaultNodeMajor = 26

var ltsMajors = []int{26, 24, 22}

var (
	aliases  = regexp.MustCompile(`(?i)^(lts/.*|node|latest|stable|current)$`)
	digits   = regexp.MustCompile(`^\d+$`)
	majMinor = regexp.MustCompile(`^\d+\.\d+$`)
	exact    = regexp.MustCompile(`^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$`)
	firstNum = regexp.MustCompile(`\d+`)
)

func fromVersionFile(text string, ok bool) string {
	if !ok {
		return ""
	}
	fields := strings.Fields(text)
	if len(fields) == 0 {
		return ""
	}
	value := strings.TrimPrefix(strings.TrimPrefix(fields[0], "v"), "V")
	if value == "" || aliases.MatchString(value) {
		return ""
	}
	if exact.MatchString(value) {
		return value
	}
	if digits.MatchString(value) || majMinor.MatchString(value) {
		return strings.SplitN(value, ".", 2)[0]
	}
	return ""
}

// fromEngines picks the newest LTS major that satisfies an `engines.node` range.
func fromEngines(r string) string {
	if r == "" {
		return ""
	}
	c, err := semver.NewConstraint(r)
	if err != nil {
		return ""
	}
	for _, major := range append([]int{DefaultNodeMajor}, ltsMajors...) {
		if c.Check(semver.MustParse(fmt.Sprintf("%d.99.0", major))) {
			return strconv.Itoa(major)
		}
	}
	// No LTS fits: the range's lowest major.
	if m := firstNum.FindString(r); m != "" {
		return m
	}
	return ""
}

func resolveNodeVersion(s *Snapshot, engines string) (version, source string) {
	if v := fromVersionFile(s.ReadText(".node-version")); v != "" {
		return v, ".node-version"
	}
	if v := fromVersionFile(s.ReadText(".nvmrc")); v != "" {
		return v, ".nvmrc"
	}
	if v := fromEngines(engines); v != "" {
		return v, "package.json engines"
	}
	return strconv.Itoa(DefaultNodeMajor), "default"
}

// --- frameworks ------------------------------------------------------------------------------

type fwContext struct {
	pm      packageManager
	scripts map[string]string
	deps    map[string]bool
	s       *Snapshot
	main    string
	config  string
}

type fwPlan struct {
	build        []contract.Step
	start        *contract.Step
	staticOutput string
	port         int
	what         string
	warnings     []string
}

type framework struct {
	id          string
	configFiles []string
	matches     func(c *fwContext) bool
	plan        func(c *fwContext) fwPlan
}

func nodeStep(args ...string) *contract.Step { s := step("node", args...); return &s }

func buildSteps(c *fwContext) []contract.Step {
	if c.scripts["build"] != "" {
		return []contract.Step{runScript(c.pm, "build")}
	}
	return []contract.Step{}
}

func scriptOr(c *fwContext, script string, fallback *contract.Step) *contract.Step {
	if c.scripts[script] != "" {
		s := runScript(c.pm, script)
		return &s
	}
	return fallback
}

func noBuildWarning(c *fwContext, what string) []string {
	if c.scripts["build"] != "" {
		return []string{}
	}
	return []string{`There's no "build" script, so ` + what + ` may not be built before it runs.`}
}

var nextExport = regexp.MustCompile(`output\s*:\s*["']export["']`)

func has(names ...string) func(c *fwContext) bool {
	return func(c *fwContext) bool {
		for _, n := range names {
			if c.deps[n] {
				return true
			}
		}
		return false
	}
}

// frameworks is ordered: the first match wins, so meta-frameworks come before their tools.
var frameworks = []framework{
	{id: "nextjs", configFiles: []string{"next.config.js", "next.config.mjs", "next.config.ts"}, matches: has("next"),
		plan: func(c *fwContext) fwPlan {
			if nextExport.MatchString(c.config) {
				return fwPlan{what: "a static Next.js website", build: buildSteps(c), staticOutput: "out"}
			}
			return fwPlan{what: "a Next.js website", build: buildSteps(c),
				start: scriptOr(c, "start", nodeStep("node_modules/next/dist/bin/next", "start")), port: 3000,
				warnings: noBuildWarning(c, "the site")}
		}},
	{id: "nuxt", matches: has("nuxt"), plan: func(c *fwContext) fwPlan {
		return fwPlan{what: "a Nuxt website", build: buildSteps(c), start: nodeStep(".output/server/index.mjs"), port: 3000,
			warnings: noBuildWarning(c, "the site")}
	}},
	{id: "remix", matches: has("@remix-run/serve", "@remix-run/dev"), plan: func(c *fwContext) fwPlan {
		return fwPlan{what: "a Remix website", build: buildSteps(c),
			start: scriptOr(c, "start", nodeStep("node_modules/@remix-run/serve/dist/cli.js", "build/index.js")), port: 3000}
	}},
	{id: "react-router", matches: has("@react-router/dev"), plan: func(c *fwContext) fwPlan {
		if c.deps["@react-router/serve"] || c.scripts["start"] != "" {
			return fwPlan{what: "a React Router website", build: buildSteps(c),
				start: scriptOr(c, "start", nodeStep("node_modules/@react-router/serve/bin.js", "build/server/index.js")), port: 3000}
		}
		return fwPlan{what: "a static React Router website", build: buildSteps(c), staticOutput: "build/client"}
	}},
	{id: "sveltekit", matches: has("@sveltejs/kit"), plan: func(c *fwContext) fwPlan {
		if c.deps["@sveltejs/adapter-static"] {
			return fwPlan{what: "a static SvelteKit website", build: buildSteps(c), staticOutput: "build"}
		}
		warnings := []string{}
		if !c.deps["@sveltejs/adapter-node"] {
			warnings = []string{"SvelteKit needs @sveltejs/adapter-node to run as a server here; with another adapter the start step will fail."}
		}
		return fwPlan{what: "a SvelteKit website", build: buildSteps(c), start: nodeStep("build"), port: 3000, warnings: warnings}
	}},
	{id: "astro", matches: has("astro"), plan: func(c *fwContext) fwPlan {
		if c.deps["@astrojs/node"] {
			return fwPlan{what: "an Astro website", build: buildSteps(c), start: nodeStep("dist/server/entry.mjs"), port: 4321}
		}
		return fwPlan{what: "a static Astro website", build: buildSteps(c), staticOutput: "dist"}
	}},
	{id: "nestjs", matches: has("@nestjs/core"), plan: func(c *fwContext) fwPlan {
		return fwPlan{what: "a NestJS API", build: buildSteps(c), start: scriptOr(c, "start:prod", nodeStep("dist/main")), port: 3000}
	}},
	{id: "create-react-app", matches: has("react-scripts"), plan: func(c *fwContext) fwPlan {
		return fwPlan{what: "a React website", build: buildSteps(c), staticOutput: "build"}
	}},
	{id: "vite", matches: has("vite"), plan: func(c *fwContext) fwPlan {
		return fwPlan{what: "a Vite website", build: buildSteps(c), staticOutput: "dist", warnings: noBuildWarning(c, "the site")}
	}},
	{id: "node-server", matches: has("express", "fastify", "koa", "hono", "@hapi/hapi", "@adonisjs/core"), plan: func(c *fwContext) fwPlan {
		start := genericStart(c)
		warnings := []string{}
		if start == nil {
			warnings = []string{`Couldn't find how to start it. Add a "start" script.`}
		}
		return fwPlan{what: "a Node.js web server", build: buildSteps(c), start: start, port: 3000, warnings: warnings}
	}},
}

var entryFiles = []string{"server.js", "server.mjs", "index.js", "index.mjs", "app.js", "main.js"}

// genericStart: the `start` script, then `main`, then a conventional entry file.
func genericStart(c *fwContext) *contract.Step {
	if c.scripts["start"] != "" {
		s := runScript(c.pm, "start")
		return &s
	}
	if c.main != "" && c.s.Has(strings.TrimPrefix(c.main, "./")) {
		return nodeStep(c.main)
	}
	for _, f := range entryFiles {
		if c.s.Has(f) {
			return nodeStep(f)
		}
	}
	return nil
}

// Chat bot libraries: an app on one of these (and no web framework) has no web port.
var botLibraries = []string{"discord.js", "telegraf", "node-telegram-bot-api", "grammy", "@slack/bolt", "eris"}

// Settings the engine provides itself; never ask the user for them.
var managedEnv = map[string]bool{"PORT": true, "HOST": true, "HOSTNAME": true, "NODE_ENV": true}

func stringMap(m map[string]any) map[string]string {
	out := map[string]string{}
	for k, v := range m {
		if s, ok := v.(string); ok {
			out[k] = s
		}
	}
	return out
}

func nodeDetector(s *Snapshot) *Detection {
	if !s.Has("package.json") {
		return nil
	}
	var pkg packageJSON
	if !s.ReadJSON("package.json", &pkg) {
		return nil // unreadable manifest: let other detectors (or the user) decide
	}
	deps := map[string]bool{}
	for k := range pkg.Dependencies {
		deps[k] = true
	}
	for k := range pkg.DevDependencies {
		deps[k] = true
	}
	pm := detectPackageManager(s, pkg.PackageManager)
	c := &fwContext{pm: pm, scripts: stringMap(pkg.Scripts), deps: deps, s: s}
	if m, ok := pkg.Main.(string); ok {
		c.main = m
	}
	var fw *framework
	for i := range frameworks {
		if frameworks[i].matches(c) {
			fw = &frameworks[i]
			break
		}
	}
	if fw != nil {
		for _, f := range fw.configFiles {
			if text, ok := s.ReadText(f); ok {
				c.config = text
				break
			}
		}
	}
	var p fwPlan
	if fw != nil {
		p = fw.plan(c)
	} else {
		start := genericStart(c)
		p = fwPlan{what: "a Node.js app", build: buildSteps(c), start: start, warnings: []string{}}
		if start == nil {
			p.warnings = []string{`Couldn't find how to start it. Add a "start" script.`}
		}
	}

	engines, _ := pkg.Engines["node"].(string)
	version, source := resolveNodeVersion(s, engines)

	bot := false
	if fw == nil {
		for _, b := range botLibraries {
			if deps[b] {
				bot = true
				break
			}
		}
	}
	installedWith := "It's installed with " + pm.name
	if pm.lockfile != "" {
		installedWith += " (from " + pm.lockfile + ")"
	}
	runsOn := "It runs on Node " + version + " (from " + source + ")."
	if source == "default" {
		runsOn = "It runs on Node " + version + " (the current LTS; the app doesn't ask for a version)."
	}
	explanation := []string{"This is " + p.what + ".", installedWith + ".", runsOn}
	switch {
	case p.staticOutput != "":
		explanation = append(explanation, `After the build, the files in "`+p.staticOutput+`" are served as a website.`)
	case p.start != nil:
		explanation = append(explanation, "It starts with: "+strings.Join(append([]string{p.start.Command}, p.start.Args...), " "))
	}
	if bot {
		explanation = append(explanation, "It's a bot: it talks to its chat service and has no web page, so it runs in the background.")
	}

	warnings := append([]string{}, p.warnings...)
	if pm.lockfile == "" {
		warnings = append(warnings, "There's no lockfile, so installs may pick newer package versions.")
	}
	if pkg.Workspaces != nil || s.Has("pnpm-workspace.yaml") {
		warnings = append(warnings, "This looks like a monorepo; it's treated as one app for now.")
	}

	runtime := &contract.PlanRuntime{Name: "node", Version: version, Source: "managed"}
	if source == "default" {
		t := true
		runtime.Flexible = &t
	}
	pmName := pm.name
	if pm.version != "" {
		pmName += "@" + pm.version
	}
	plan := contract.Plan{
		Detector:       "node",
		Runtime:        runtime,
		PackageManager: &pmName,
		Install:        []contract.Step{installStep(pm, s)},
		Build:          p.build,
		Start:          p.start,
		Workdir:        ".",
		Ports:          []contract.PlanPort{},
		Env:            envFromExamples(s),
		Notes:          explanation,
	}
	if p.staticOutput != "" {
		so := p.staticOutput
		plan.StaticOutput = &so
	}
	if p.staticOutput == "" && !bot {
		port := contract.PlanPort{Name: "web", Protocol: "http"}
		if p.port != 0 {
			pt := p.port
			port.Target = &pt
		}
		plan.Ports = []contract.PlanPort{port}
		if p.start != nil {
			plan.HealthCheck = []byte(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
		}
	}
	runnable := p.start != nil || p.staticOutput != ""
	specificity := 1
	switch {
	case !runnable:
		plan.Confidence = 0.3
	case fw != nil:
		plan.Confidence = 0.95
	default:
		plan.Confidence = 0.8
	}
	if fw != nil {
		specificity = 2
	}
	return &Detection{Confidence: plan.Confidence, Specificity: specificity, Plan: plan, Explanation: explanation, Warnings: warnings}
}

func envFromExamples(s *Snapshot) []contract.PlanEnvVar {
	out := []contract.PlanEnvVar{}
	for _, f := range EnvExampleFiles {
		if s.Has(f) {
			if text, ok := s.ReadText(f); ok && text != "" {
				for _, v := range ParseEnvExample(text) {
					if !managedEnv[v.Key] {
						out = append(out, v)
					}
				}
			}
			break
		}
	}
	return out
}
