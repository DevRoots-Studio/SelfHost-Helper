package detect

import (
	"encoding/json"
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Rust apps (09-detection-pipeline, ADR-0045): built with a managed toolchain by
// `cargo build --release` into .selfhost/target, then the binary runs; the toolchain from
// rust-toolchain(.toml), else stable. Axum, Actix Web, Rocket and other servers are named.

// RustTargetDir is where the release build goes: inside .selfhost, which detection skips.
const RustTargetDir = ".selfhost/target"

var (
	rustManagedEnv = map[string]bool{"PORT": true, "HOST": true}
	// rustFrameworks are web frameworks by crate, most specific first.
	rustFrameworks = [][2]string{{"axum", "Axum"}, {"actix-web", "Actix Web"}, {"rocket", "Rocket"}, {"poem", "Poem"},
		{"warp", "Warp"}, {"salvo", "Salvo"}, {"tide", "Tide"}, {"hyper", "Hyper"}}
	rustChannel = regexp.MustCompile(`channel\s*=\s*["']([^"']+)["']`)
	rustBinFile = regexp.MustCompile(`^src/bin/([^/]+?)(?:\.rs|/main\.rs)$`)
	vowelStart  = regexp.MustCompile(`^[AEIOU]`)
)

// resolveToolchain: rust-toolchain.toml's [toolchain] channel, the older rust-toolchain, or stable.
func resolveToolchain(s *Snapshot) (channel, source string) {
	if doc, ok := s.readTOML("rust-toolchain.toml"); ok {
		if c, ok := doc.get("toolchain", "channel").(string); ok && strings.TrimSpace(c) != "" {
			return strings.TrimSpace(c), "rust-toolchain.toml"
		}
	}
	if text, _ := s.ReadText("rust-toolchain"); strings.TrimSpace(text) != "" {
		plain := strings.TrimSpace(text)
		// The legacy file is either a bare channel or TOML.
		if m := rustChannel.FindStringSubmatch(plain); m != nil {
			return m[1], "rust-toolchain"
		}
		if c := strings.TrimSpace(newline.Split(plain, -1)[0]); c != "" {
			return c, "rust-toolchain"
		}
	}
	return "stable", "default"
}

// rustBinary is what `cargo run` would pick: default-run, the bin named like the package, the only one.
func rustBinary(cargo *tomlDoc, s *Snapshot) string {
	pkg, _ := cargo.get("package", "name").(string)
	bins := map[string]bool{}
	if list, ok := asList(cargo.get("bin")); ok {
		for _, b := range list {
			if t, ok := asTable(b); ok {
				if n, ok := t["name"].(string); ok {
					bins[n] = true
				}
			}
		}
	}
	if pkg != "" && s.Has("src/main.rs") {
		bins[pkg] = true
	}
	for _, f := range s.Files {
		if m := rustBinFile.FindStringSubmatch(f); m != nil && m[1] != "" {
			bins[m[1]] = true
		}
	}
	if run, ok := cargo.get("package", "default-run").(string); ok && bins[run] {
		return run
	}
	if pkg != "" && bins[pkg] {
		return pkg
	}
	if len(bins) == 1 {
		for b := range bins {
			return b
		}
	}
	return ""
}

func rustDetector(s *Snapshot) *Detection {
	if !s.Has("Cargo.toml") {
		return nil
	}
	cargo, ok := s.readTOML("Cargo.toml")
	if !ok || cargo == nil {
		cargo = &tomlDoc{data: map[string]any{}}
	}
	deps, _ := asTable(cargo.get("dependencies"))
	framework := ""
	for _, f := range rustFrameworks {
		if _, ok := deps[f[0]]; ok {
			framework = f[1]
			break
		}
	}
	channel, source := resolveToolchain(s)
	binary := rustBinary(cargo, s)
	locked := s.Has("Cargo.lock")
	warnings := []string{}

	fetch := []string{"fetch"}
	if locked {
		fetch = append(fetch, "--locked")
	}
	install := []contract.Step{{Command: "cargo", Args: fetch}}
	build := []contract.Step{}
	var start *contract.Step
	if binary != "" {
		args := []string{"build", "--release"}
		if locked {
			args = append(args, "--locked")
		}
		build = append(build, contract.Step{Command: "cargo", Args: append(args, "--target-dir", RustTargetDir, "--bin", binary)})
		start = &contract.Step{Command: "./" + RustTargetDir + "/release/" + binary, Args: []string{}}
	} else {
		_, hasPackage := cargo.data["package"]
		if _, workspace := cargo.data["workspace"]; workspace && !hasPackage {
			warnings = append(warnings, "This is a Cargo workspace. Add the member to run as its own app, or set the commands by hand.")
		} else {
			warnings = append(warnings, "Couldn't tell which program to run (no src/main.rs, or several binaries). Set the start command by hand.")
		}
	}
	if !locked {
		warnings = append(warnings, "There's no Cargo.lock, so builds may pick newer crate versions.")
	}
	if framework == "Rocket" {
		warnings = append(warnings, "Rocket listens on ROCKET_PORT and ROCKET_ADDRESS: set them to match the PORT setting.")
	} else if start != nil {
		warnings = append(warnings, "Make sure the app listens on the port in the PORT setting.")
	}
	what := "a Rust project"
	switch {
	case framework != "" && vowelStart.MatchString(framework):
		what = "an " + framework + " app"
	case framework != "":
		what = "a " + framework + " app"
	case binary != "":
		what = "a Rust program"
	}
	explanation := []string{"This is " + what + "."}
	if binary != "" {
		explanation = append(explanation, "It's built with cargo in release mode, into "+RustTargetDir+", then "+binary+" runs.")
	}
	if source == "default" {
		explanation = append(explanation, "It's built with stable Rust (the app doesn't ask for a toolchain).")
	} else {
		explanation = append(explanation, "It's built with Rust "+channel+" (from "+source+").")
	}
	pm := "cargo"
	plan := contract.Plan{Detector: "rust", Runtime: &contract.PlanRuntime{Name: "rust", Version: channel, Source: "managed"},
		PackageManager: &pm, Install: install, Build: build, Start: start, Workdir: ".",
		Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}}, Env: envFromExamples(s, rustManagedEnv), Notes: explanation}
	if source == "default" {
		yes := true
		plan.Runtime.Flexible = &yes
	}
	if start != nil {
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	switch {
	case start == nil:
		plan.Confidence = 0.3
	case framework != "":
		plan.Confidence = 0.9
	default:
		plan.Confidence = 0.75
	}
	d := &Detection{Confidence: plan.Confidence, Specificity: 1, Plan: plan, Explanation: explanation, Warnings: warnings}
	if framework != "" {
		d.Specificity = 2
	}
	if name, ok := cargo.get("package", "name").(string); ok {
		d.SuggestedName = strings.TrimSpace(name)
	}
	return d
}
