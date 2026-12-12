package detect

import (
	"encoding/json"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// .NET apps (09-detection-pipeline, ADR-0041): a project file that builds a web app (the Web SDK)
// or a console app, published with a managed .NET SDK into .selfhost/publish and started with
// `dotnet <App>.dll`. The SDK is the one global.json pins, else the newest of the project's
// target framework's channel.

const (
	// DotnetOutputDir is where `dotnet publish` puts the app, inside its folder.
	DotnetOutputDir = ".selfhost/publish"
	// DefaultDotnetChannel is the current LTS, for apps that don't name a framework.
	DefaultDotnetChannel = "10.0"
	maxDotnetProjects    = 50
)

var (
	dotnetManagedEnv = map[string]bool{"PORT": true, "ASPNETCORE_URLS": true, "ASPNETCORE_HTTP_PORTS": true}
	projectFile      = regexp.MustCompile(`\.(cs|fs|vb)proj$`)
	ignoredDir       = regexp.MustCompile(`(^|/)(bin|obj|node_modules|\.[^/]*)/`)
	testDir          = regexp.MustCompile(`(?i)(^|/)tests?/`)
	projectSdk       = regexp.MustCompile(`<Project\b[^>]*\bSdk\s*=\s*"([^"/]+)`)
	sdkElement       = regexp.MustCompile(`<Sdk\b[^>]*\bName\s*=\s*"([^"/]+)"`)
	packageRef       = regexp.MustCompile(`<PackageReference\b[^>]*\bInclude\s*=\s*"([^"]+)"`)
	tfmChannel       = regexp.MustCompile(`^net(?:coreapp)?(\d+)\.(\d+)(?:-|$)`)
	jsonComments     = regexp.MustCompile(`("(?:[^"\\]|\\.)*")|//[^\n]*|/\*[\s\S]*?\*/`)
	plainVersion     = regexp.MustCompile(`^\d+\.\d+\.\d+`)
	exeOutput        = regexp.MustCompile(`(?i)^exe$`)
	trueText         = regexp.MustCompile(`(?i)^true$`)
	notAlnum         = regexp.MustCompile(`[^A-Za-z0-9]+`)
	camelHump        = regexp.MustCompile(`([a-z0-9])([A-Z])`)
	edgeDashes       = regexp.MustCompile(`^-+|-+$`)
)

type dotnetProject struct {
	sdk, rawSdk, assemblyName, outputType string
	targetFrameworks                      []string
	isTest                                bool
}

func msbuildFirst(xml, tag string) *string {
	m := regexp.MustCompile(`<` + tag + `(?:\s[^>]*)?>\s*([^<]*?)\s*</` + tag + `>`).FindStringSubmatch(xml)
	if m == nil {
		return nil
	}
	return &m[1]
}

// parseProject is a small reader: what detection needs from MSBuild's evaluation.
func parseProject(text string) dotnetProject {
	xml := xmlComment.ReplaceAllString(text, "")
	var p dotnetProject
	if m := projectSdk.FindStringSubmatch(xml); m != nil {
		p.rawSdk = m[1]
	} else if m := sdkElement.FindStringSubmatch(xml); m != nil {
		p.rawSdk = m[1]
	}
	p.sdk = strings.TrimSpace(p.rawSdk)
	frameworks := msbuildFirst(xml, "TargetFrameworks")
	if frameworks == nil {
		frameworks = msbuildFirst(xml, "TargetFramework")
	}
	p.targetFrameworks = []string{}
	for _, f := range strings.Split(deref(frameworks), ";") {
		if f = strings.TrimSpace(f); f != "" && !strings.Contains(f, "$(") {
			p.targetFrameworks = append(p.targetFrameworks, f)
		}
	}
	if a := deref(msbuildFirst(xml, "AssemblyName")); !strings.Contains(a, "$(") {
		p.assemblyName = a
	}
	p.outputType = deref(msbuildFirst(xml, "OutputType"))
	testSdk := false
	for _, m := range packageRef.FindAllStringSubmatch(xml, -1) {
		testSdk = testSdk || m[1] == "Microsoft.NET.Test.Sdk"
	}
	p.isTest = trueText.MatchString(deref(msbuildFirst(xml, "IsTestProject"))) || testSdk || p.rawSdk == "MSTest.Sdk"
	return p
}

func (p dotnetProject) web() bool {
	return p.sdk == "Microsoft.NET.Sdk.Web" || p.sdk == "Microsoft.NET.Sdk.Razor"
}

// channelOf: "net8.0" → "8.0", "netcoreapp3.1" → "3.1"; "" for .NET Framework (net48) and others.
func channelOf(tfm string) string {
	m := tfmChannel.FindStringSubmatch(strings.ToLower(strings.TrimSpace(tfm)))
	if m == nil {
		return ""
	}
	a, _ := strconv.Atoi(m[1])
	b, _ := strconv.Atoi(m[2])
	return strconv.Itoa(a) + "." + strconv.Itoa(b)
}

func compareDotted(a, b string) int {
	split := func(s string) []int {
		var out []int
		for _, part := range regexp.MustCompile(`[.-]`).Split(s, -1) {
			n, _ := strconv.Atoi(leadingDigits(part))
			out = append(out, n)
		}
		return out
	}
	pa, pb := split(a), split(b)
	for i := 0; i < max(len(pa), len(pb)); i++ {
		var x, y int
		if i < len(pa) {
			x = pa[i]
		}
		if i < len(pb) {
			y = pb[i]
		}
		if x != y {
			return x - y
		}
	}
	return 0
}

// leadingDigits is what JavaScript's parseInt reads.
func leadingDigits(s string) string {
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

func newestChannel(tfms []string) (tfm, channel string) {
	for _, t := range tfms {
		c := channelOf(t)
		if c == "" {
			continue
		}
		if channel == "" || compareDotted(c, channel) > 0 {
			tfm, channel = t, c
		}
	}
	return tfm, channel
}

// globalJSONSdk is the SDK version global.json pins (it may have comments), when it's plain.
func globalJSONSdk(text string) string {
	clean := jsonComments.ReplaceAllStringFunc(text, func(all string) string {
		if strings.HasPrefix(all, `"`) {
			return all
		}
		return ""
	})
	var doc any
	if json.Unmarshal([]byte(clean), &doc) != nil {
		return ""
	}
	obj, _ := doc.(map[string]any)
	sdk, _ := obj["sdk"].(map[string]any)
	if v, ok := sdk["version"].(string); ok && plainVersion.MatchString(v) {
		return v
	}
	return ""
}

type dotnetFound struct {
	file    string
	project dotnetProject
}

func pathDepth(file string) int { return len(strings.Split(file, "/")) }

func projectBase(file string) string {
	return projectFile.ReplaceAllString(file[strings.LastIndex(file, "/")+1:], "")
}

func dotnetDetector(s *Snapshot) *Detection {
	var files []string
	for _, f := range s.Files {
		if projectFile.MatchString(f) && !ignoredDir.MatchString(f) {
			files = append(files, f)
		}
	}
	if len(files) == 0 {
		return nil
	}
	byDepthThenName := func(list []string) func(i, j int) bool {
		return func(i, j int) bool {
			if a, b := pathDepth(list[i]), pathDepth(list[j]); a != b {
				return a < b
			}
			return localeOrder.CompareString(list[i], list[j]) < 0
		}
	}
	sort.SliceStable(files, byDepthThenName(files))
	if len(files) > maxDotnetProjects {
		files = files[:maxDotnetProjects]
	}
	var candidates []dotnetFound
	for _, f := range files {
		text, _ := s.ReadText(f)
		p := parseProject(text)
		if !p.isTest && !testDir.MatchString(f) && (p.web() || exeOutput.MatchString(p.outputType)) {
			candidates = append(candidates, dotnetFound{f, p})
		}
	}
	rank := func(f dotnetFound) int {
		if f.project.web() {
			return 0
		}
		return 1
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		a, b := candidates[i], candidates[j]
		if rank(a) != rank(b) {
			return rank(a) < rank(b)
		}
		if da, db := pathDepth(a.file), pathDepth(b.file); da != db {
			return da < db
		}
		return localeOrder.CompareString(a.file, b.file) < 0
	})
	var main *dotnetFound
	if len(candidates) > 0 {
		main = &candidates[0]
	}
	pinned := ""
	if s.Has("global.json") {
		text, _ := s.ReadText("global.json")
		pinned = globalJSONSdk(text)
	}
	tfm, channel := "", ""
	framework := ""
	web := false
	if main != nil {
		tfm, channel = newestChannel(main.project.targetFrameworks)
		web = main.project.web()
		for _, t := range main.project.targetFrameworks {
			if channelOf(t) == "" {
				framework = t
				break
			}
		}
	}

	warnings := []string{}
	build, install := []contract.Step{}, []contract.Step{}
	var start *contract.Step
	switch {
	case main != nil && channel != "":
		assembly := main.project.assemblyName
		if assembly == "" {
			assembly = projectBase(main.file)
		}
		install = append(install, contract.Step{Command: "dotnet", Args: []string{"restore", main.file}})
		args := []string{"publish", main.file, "-c", "Release"}
		if len(main.project.targetFrameworks) > 1 {
			args = append(args, "-f", tfm)
		}
		build = append(build, contract.Step{Command: "dotnet", Args: append(args, "-o", DotnetOutputDir, "--no-restore")})
		startArgs := []string{DotnetOutputDir + "/" + assembly + ".dll"}
		if web {
			// Command-line configuration, read by WebApplication.CreateBuilder(args).
			startArgs = append(startArgs, "--urls", "http://${HOST}:${PORT}")
		}
		start = &contract.Step{Command: "dotnet", Args: startArgs}
		var others []string
		for _, c := range candidates[1:] {
			others = append(others, c.file)
		}
		if len(others) > 0 {
			warnings = append(warnings, "There are other apps here too ("+strings.Join(others, ", ")+"); this runs "+main.file+". Change the commands to run another.")
		}
		if !web {
			warnings = append(warnings, "Make sure the app listens on the port in the PORT setting.")
		}
	case main != nil && framework != "":
		warnings = append(warnings, "This is a .NET Framework app ("+framework+"). Only .NET (Core) apps, net5.0 and newer or netcoreapp, run here.")
	case main != nil:
		warnings = append(warnings, "Couldn't tell which .NET framework this app targets. Set the commands by hand.")
	default:
		warnings = append(warnings, "Couldn't find a web or console app to run (only libraries or tests). Set the commands by hand.")
	}

	what := "a .NET project"
	switch {
	case web:
		what = "an ASP.NET Core app"
	case main != nil:
		what = "a .NET console app"
	}
	first := "This is " + what + "."
	if main != nil {
		first = "This is " + what + " (" + main.file + ")."
	}
	explanation := []string{first}
	switch {
	case pinned != "":
		explanation = append(explanation, "It's built with the .NET SDK "+pinned+" that global.json asks for.")
	case channel != "":
		explanation = append(explanation, "It's built with the newest .NET "+channel+" SDK (it targets "+tfm+").")
	default:
		explanation = append(explanation, "It's built with the newest .NET "+DefaultDotnetChannel+" SDK.")
	}
	if start != nil {
		explanation = append(explanation, "It's published to "+DotnetOutputDir+" and starts with: dotnet "+strings.Join(start.Args, " "))
	}
	version := pinned
	if version == "" {
		version = channel
	}
	plan := contract.Plan{Detector: "dotnet", Runtime: &contract.PlanRuntime{Name: "dotnet", Version: version, Source: "managed"},
		Install: install, Build: build, Start: start, Workdir: ".", Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}},
		Env: envFromExamples(s, dotnetManagedEnv), Notes: explanation}
	if version == "" {
		yes := true
		plan.Runtime.Version, plan.Runtime.Flexible = DefaultDotnetChannel, &yes
	}
	if start != nil {
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	switch {
	case start == nil:
		plan.Confidence = 0.3
	case web:
		plan.Confidence = 0.9
	default:
		plan.Confidence = 0.75
	}
	d := &Detection{Confidence: plan.Confidence, Specificity: 1, Plan: plan, Explanation: explanation, Warnings: warnings}
	if web {
		d.Specificity = 2
	}
	if main != nil {
		name := main.project.assemblyName
		if name == "" {
			name = projectBase(main.file)
		}
		name = camelHump.ReplaceAllString(notAlnum.ReplaceAllString(name, "-"), "${1}-${2}")
		d.SuggestedName = strings.ToLower(edgeDashes.ReplaceAllString(name, ""))
	}
	return d
}
