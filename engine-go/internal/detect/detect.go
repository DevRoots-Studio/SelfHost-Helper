package detect

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Detection is one detector's proposal.
type Detection struct {
	Confidence  float64
	Specificity int
	Plan        contract.Plan
	Explanation []string
	Warnings    []string
	// SuggestedName is the app's own name from its manifest, if it has one.
	SuggestedName string
}

type detector struct {
	id  string
	run func(*Snapshot) *Detection
}

// Built-in detectors (ADR-0011), in the TypeScript engine's order (it breaks ties). Its other
// ecosystem (Rust) follows in milestone 3 (ADR-0060).
var detectors = []detector{{"node", nodeDetector}, {"python", pythonDetector}, {"go", golangDetector}, {"java", javaDetector}, {"dotnet", dotnetDetector}, {"ruby", rubyDetector}, {"php", phpDetector}, {"static", staticDetector}}

// FolderError is a folder that can't be used, with a message fit for the user.
type FolderError struct{ msg string }

func (e *FolderError) Error() string { return e.msg }

// CheckFolder returns an existing folder as an absolute path.
func CheckFolder(folder string) (string, error) {
	abs, err := filepath.Abs(folder)
	if err != nil {
		return "", &FolderError{"There's no folder at " + folder}
	}
	info, err := os.Stat(abs)
	if err != nil {
		return "", &FolderError{"There's no folder at " + abs}
	}
	if !info.IsDir() {
		return "", &FolderError{abs + " is a file, not a folder"}
	}
	return abs, nil
}

var scope = regexp.MustCompile(`^@[^/]+/`)

// Folder runs every detector over a folder and proposes a plan.
func Folder(folder string) (contract.DetectionResult, error) {
	root, err := CheckFolder(folder)
	if err != nil {
		return contract.DetectionResult{}, err
	}
	snapshot := NewSnapshot(root)
	type found struct {
		id string
		d  *Detection
	}
	var all []found
	for _, det := range detectors {
		if d := det.run(snapshot); d != nil {
			all = append(all, found{det.id, d})
		}
	}
	// Rank by confidence, then specificity (framework beats language).
	sort.SliceStable(all, func(i, j int) bool {
		if all[i].d.Confidence != all[j].d.Confidence {
			return all[i].d.Confidence > all[j].d.Confidence
		}
		return all[i].d.Specificity > all[j].d.Specificity
	})
	result := contract.DetectionResult{
		Explanation:  []string{},
		Warnings:     []string{"We couldn't tell what kind of app this is. You can still run it with your own command."},
		Alternatives: []contract.Alternative{},
	}
	name := ""
	if len(all) > 0 {
		best := all[0].d
		if err := best.Plan.Validate(); err != nil {
			return result, fmt.Errorf("detector %s made an invalid plan: %w", all[0].id, err)
		}
		plan := best.Plan
		result.Plan = &plan
		result.Explanation = append([]string{}, best.Explanation...)
		result.Warnings = append([]string{}, best.Warnings...)
		name = best.SuggestedName
		for _, f := range all[1:] {
			result.Alternatives = append(result.Alternatives, contract.Alternative{Detector: f.id, Confidence: f.d.Confidence})
		}
	}
	if name == "" {
		var pkg struct {
			Name any `json:"name"`
		}
		if snapshot.ReadJSON("package.json", &pkg) {
			if s, ok := pkg.Name.(string); ok {
				name = scope.ReplaceAllString(s, "")
			}
		}
	}
	if name == "" {
		name = filepath.Base(root)
	}
	if name == "" || name == "." || name == string(filepath.Separator) {
		name = "My app"
	}
	result.SuggestedName = name
	return result, nil
}
