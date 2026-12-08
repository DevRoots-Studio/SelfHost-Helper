package detect

import (
	"regexp"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// EnvExampleFiles document an app's settings, in order of preference.
var EnvExampleFiles = []string{".env.example", ".env.sample", ".env.template", "example.env"}

var (
	keyPattern  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	secretHint  = regexp.MustCompile(`(?i)(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|_KEY$|CREDENTIAL|DSN)`)
	placeholder = regexp.MustCompile(`(?i)^(changeme|change_me|your[-_ ].*|xxx+|<.*>|\.\.\.|todo|replace[-_ ]?me)$`)
	quoted      = regexp.MustCompile(`^(["'])(.*?)(["'])(\s+#.*)?$`)
	inlineHash  = regexp.MustCompile(`\s#`)
	exportWord  = regexp.MustCompile(`^export\s+`)
	commentMark = regexp.MustCompile(`^#+\s?`)
)

// ParseEnvExample reads a `.env.example`-style file into the settings an app needs. A comment
// right above a key describes it; a key without a usable value is required; names that look like
// credentials are secret and never get a default.
func ParseEnvExample(text string) []contract.PlanEnvVar {
	var order []string
	vars := map[string]contract.PlanEnvVar{}
	var comment []string
	for _, raw := range regexp.MustCompile(`\r?\n`).Split(text, -1) {
		line := strings.TrimSpace(raw)
		if line == "" {
			comment = nil
			continue
		}
		if strings.HasPrefix(line, "#") {
			comment = append(comment, commentMark.ReplaceAllString(line, ""))
			continue
		}
		assignment := exportWord.ReplaceAllString(line, "")
		eq := strings.IndexByte(assignment, '=')
		key := assignment
		if eq != -1 {
			key = assignment[:eq]
		}
		key = strings.TrimSpace(key)
		if !keyPattern.MatchString(key) {
			comment = nil
			continue
		}
		value := ""
		if eq != -1 {
			value = parseValue(strings.TrimSpace(assignment[eq+1:]))
		}
		secret := secretHint.MatchString(key)
		usable := value != "" && !placeholder.MatchString(value)
		v := contract.PlanEnvVar{Key: key, Required: secret || !usable, Secret: secret}
		if usable && !secret {
			v.Default = &value
		}
		if len(comment) > 0 {
			d := strings.Join(comment, " ")
			v.Description = &d
		}
		if _, seen := vars[key]; !seen {
			order = append(order, key)
		}
		vars[key] = v
		comment = nil
	}
	out := make([]contract.PlanEnvVar, 0, len(order))
	for _, k := range order {
		out = append(out, vars[k])
	}
	return out
}

func parseValue(raw string) string {
	if m := quoted.FindStringSubmatch(raw); m != nil && m[1] == m[3] {
		return m[2]
	}
	if loc := inlineHash.FindStringIndex(raw); loc != nil {
		return strings.TrimSpace(raw[:loc[0]])
	}
	return raw
}
