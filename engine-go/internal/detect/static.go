package detect

import "github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"

// Folders where a ready-made site commonly lives, in order of preference.
var siteDirs = []string{"public", "dist", "build", "site", "docs", "www", "_site"}

// staticDetector finds plain static websites: an index.html with no build system. Built sites
// are planned by their own detector, which outranks this one.
func staticDetector(s *Snapshot) *Detection {
	root := ""
	if s.Has("index.html") {
		root = "."
	} else {
		for _, d := range siteDirs {
			if s.Has(d + "/index.html") {
				root = d
				break
			}
		}
	}
	if root == "" {
		return nil
	}
	confidence := 0.6
	if s.Has("package.json") {
		confidence = 0.2 // probably a build; the node detector knows better
	} else if root == "." {
		confidence = 0.9
	}
	where := `the "` + root + `" folder`
	if root == "." {
		where = "the project folder"
	}
	explanation := []string{
		"This is a static website (HTML, CSS and JavaScript files).",
		"The files in " + where + " are served as they are; nothing needs to be built.",
	}
	return &Detection{
		Confidence:  confidence,
		Specificity: 1,
		Explanation: explanation,
		Warnings:    []string{},
		Plan: contract.Plan{
			Detector:     "static",
			Confidence:   confidence,
			Install:      []contract.Step{},
			Build:        []contract.Step{},
			StaticOutput: &root,
			Workdir:      ".",
			Ports:        []contract.PlanPort{},
			Env:          []contract.PlanEnvVar{},
			Notes:        explanation,
		},
	}
}
