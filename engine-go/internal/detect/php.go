package detect

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// PHP apps (09-detection-pipeline, ADR-0044): packages installed with a managed Composer into
// the app's vendor; the PHP version from .php-version or composer.json; Laravel (artisan serve),
// Symfony, Slim and plain sites on PHP's built-in server.

var (
	// SupportedPHPs are the PHP minors with a managed build, newest first.
	SupportedPHPs = []string{"8.5", "8.4", "8.3"}
	// DefaultPHP is picked when anything goes: the newest every major framework supports.
	DefaultPHP = "8.4"

	phpManagedEnv = map[string]bool{"PORT": true, "HOST": true}
	// phpManagedExtensions are in the managed PHP builds; anything else an app requires is explained.
	phpManagedExtensions = map[string]bool{}

	phpParts      = regexp.MustCompile(`^(\d+)(?:\.(\d+|\*|x))?(?:\.(\d+|\*|x))?`)
	phpClause     = regexp.MustCompile(`^(\^|~|>=|<=|>|<|==?|!=)?\s*v?([\d.*x]+)$`)
	phpAlternates = regexp.MustCompile(`\s*\|\|?\s*`)
	phpOperator   = regexp.MustCompile(`\s*(>=|<=|>|<|\^|~|!=|==?)\s*`)
	phpSeparators = regexp.MustCompile(`[\s,]+`)
	phpPinned     = regexp.MustCompile(`^\d+\.\d+(?:\.\d+)?`)
	phpAsked      = regexp.MustCompile(`(\d+\.\d+)`)
)

func init() {
	for _, e := range strings.Fields(`bcmath bz2 calendar ctype curl date dom exif fileinfo filter ftp gd gmp hash iconv
		json libxml mbstring mysqlnd openssl pcntl pcre pdo pdo_mysql pdo_pgsql pdo_sqlite pgsql phar posix random
		redis reflection session simplexml soap sockets spl sqlite3 standard tokenizer xml xmlreader xmlwriter zip zlib`) {
		phpManagedExtensions[e] = true
	}
}

type phpVer struct {
	major        int
	minor, patch *int
}

func parsePHPParts(v string) (phpVer, bool) {
	m := phpParts.FindStringSubmatch(strings.TrimSpace(v))
	if m == nil {
		return phpVer{}, false
	}
	num := func(s string) *int {
		if s == "" || s == "*" || s == "x" {
			return nil
		}
		n, _ := strconv.Atoi(s)
		return &n
	}
	major, _ := strconv.Atoi(m[1])
	return phpVer{major, num(m[2]), num(m[3])}, true
}

func orZero(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}

func phpCmp(v, bound string) int {
	a, _ := parsePHPParts(v)
	b, _ := parsePHPParts(bound)
	if a.major != b.major {
		return a.major - b.major
	}
	return orZero(a.minor) - orZero(b.minor)
}

// phpClauseOK: does minor v satisfy one Composer clause ("^8.1", "~8.2", ">=8.1", "8.3.*")?
func phpClauseOK(v, raw string) bool {
	c := strings.TrimPrefix(strings.TrimSpace(raw), "v")
	if c == "" || c == "*" {
		return true
	}
	m := phpClause.FindStringSubmatch(c)
	if m == nil || m[2] == "" {
		return true // unknown form: don't rule anything out
	}
	op := m[1]
	bound, ok1 := parsePHPParts(m[2])
	mine, ok2 := parsePHPParts(v)
	if !ok1 || !ok2 {
		return true
	}
	sameMinor := mine.minor != nil && bound.minor != nil && *mine.minor == *bound.minor
	switch op {
	case "^":
		return mine.major == bound.major && orZero(mine.minor) >= orZero(bound.minor)
	case "~":
		// ~8.2 means >=8.2 <9; ~8.2.3 means >=8.2.3 <8.3.
		if bound.patch != nil {
			return mine.major == bound.major && (sameMinor || (mine.minor == nil && bound.minor == nil))
		}
		return mine.major == bound.major && orZero(mine.minor) >= orZero(bound.minor)
	case ">=":
		return phpCmp(v, m[2]) >= 0
	case ">":
		// ">8.1.2" still allows 8.1.3; at minor precision only ">8.1" leaves 8.1 out.
		if bound.patch != nil {
			return phpCmp(v, m[2]) >= 0
		}
		return phpCmp(v, m[2]) > 0
	case "<=":
		return phpCmp(v, m[2]) <= 0
	case "<":
		// "<8.4" leaves 8.4 out; "<8.4.5" lets 8.4 in (its earlier patches).
		if bound.patch != nil && *bound.patch > 0 {
			return phpCmp(v, m[2]) <= 0
		}
		return phpCmp(v, m[2]) < 0
	case "!=":
		return true
	}
	// "8.3", "8.3.*", "8.3.4", "=8.3": that minor (or that major for "8" / "8.*").
	if bound.minor == nil {
		return mine.major == bound.major
	}
	return mine.major == bound.major && sameMinor
}

// phpSatisfies: does minor v satisfy a constraint ("^8.1 || ^8.2", ">=8.1 <8.4", ">=8.1,<8.4")?
func phpSatisfies(v, constraint string) bool {
	for _, alt := range phpAlternates.Split(constraint, -1) {
		ok := true
		for _, c := range phpSeparators.Split(phpOperator.ReplaceAllString(alt, " ${1}"), -1) {
			if c != "" {
				ok = ok && phpClauseOK(v, c)
			}
		}
		if ok {
			return true
		}
	}
	return false
}

func pickPHP(constraint string) string {
	if phpSatisfies(DefaultPHP, constraint) {
		return DefaultPHP
	}
	for _, v := range SupportedPHPs {
		if phpSatisfies(v, constraint) {
			return v
		}
	}
	return ""
}

// resolvePHPVersion: .php-version, then config.platform.php, then require.php; else the default.
func resolvePHPVersion(versionFile string, platformPHP, requirePHP any) (version, source string) {
	first := ""
	for _, line := range newline.Split(versionFile, -1) {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
			first = line
			break
		}
	}
	if pinned := phpPinned.FindString(first); pinned != "" {
		return pinned, ".php-version"
	}
	if p, ok := platformPHP.(string); ok {
		if v := phpPinned.FindString(p); v != "" {
			return v, "config.platform.php"
		}
	}
	if r, ok := requirePHP.(string); ok {
		if picked := pickPHP(r); picked != "" {
			return picked, "require.php"
		}
		// Nothing managed fits: the version it asks for, so the plan says so honestly.
		if m := phpAsked.FindStringSubmatch(r); m != nil {
			return m[1], "require.php"
		}
	}
	return DefaultPHP, "default"
}

// LaravelSetup is Laravel's first-run setup as `php -r`, so it needs no shell: a .env from
// .env.example, an APP_KEY when it's empty (never replaced), and the SQLite file when needed.
var LaravelSetup = strings.Join([]string{
	"if (!file_exists('.env') && file_exists('.env.example')) copy('.env.example', '.env');",
	"$env = file_exists('.env') ? file_get_contents('.env') : '';",
	`if (!preg_match('/^APP_KEY=\S+/m', $env)) passthru(escapeshellarg(PHP_BINARY) . ' artisan key:generate --force --no-interaction', $code);`,
	`if (preg_match('/^DB_CONNECTION=sqlite\s*$/m', $env) && !preg_match('/^DB_DATABASE=\S/m', $env) && is_dir('database') && !file_exists('database/database.sqlite')) touch('database/database.sqlite');`,
	"exit($code ?? 0);",
}, " ")

func phpBuiltInServer(docroot string) *contract.Step {
	return &contract.Step{Command: "php", Args: []string{"-S", pyHost + ":" + pyPort, "-t", docroot}}
}

type phpPlan struct {
	what     string
	start    *contract.Step
	build    []contract.Step
	warnings []string
}

type phpFramework struct {
	id      string
	matches func(s *Snapshot, packages map[string]bool) bool
	plan    func() phpPlan
}

var phpFrameworks = []phpFramework{
	{"laravel", func(s *Snapshot, p map[string]bool) bool { return p["laravel/framework"] && s.Has("artisan") }, func() phpPlan {
		return phpPlan{what: "a Laravel app",
			build: []contract.Step{{Command: "php", Args: []string{"-r", LaravelSetup}}, {Command: "php", Args: []string{"artisan", "migrate", "--force", "--no-interaction"}}},
			start: &contract.Step{Command: "php", Args: []string{"artisan", "serve", "--host=" + pyHost, "--port=" + pyPort}},
			warnings: []string{"Each deploy runs the database migrations (php artisan migrate). Remove that step if the database isn't ready yet.",
				"It runs on PHP's built-in server through artisan serve, which is fine for a few users."}}
	}},
	{"symfony", func(s *Snapshot, p map[string]bool) bool {
		return p["symfony/framework-bundle"] && s.Has("public/index.php")
	}, func() phpPlan {
		return phpPlan{what: "a Symfony app", start: phpBuiltInServer("public"), warnings: []string{"It runs on PHP's built-in server, which is fine for a few users."}}
	}},
	{"slim", func(s *Snapshot, p map[string]bool) bool { return p["slim/slim"] && s.Has("public/index.php") }, func() phpPlan {
		return phpPlan{what: "a Slim app", start: phpBuiltInServer("public")}
	}},
}

func phpGenericPlan(s *Snapshot) *phpPlan {
	if s.Has("public/index.php") {
		return &phpPlan{what: "a PHP app", start: phpBuiltInServer("public")}
	}
	if s.Has("index.php") {
		what := "a PHP site"
		if s.Has("wp-load.php") {
			what = "a WordPress site"
		}
		return &phpPlan{what: what, start: phpBuiltInServer("."),
			warnings: []string{"Every file in the folder can be downloaded, .env and composer.json included. Keep secrets outside it, or move the site into a public folder."}}
	}
	return nil
}

func phpDetector(s *Snapshot) *Detection {
	composer := s.Has("composer.json")
	if !composer && !s.Has("index.php") && !s.Has("public/index.php") {
		return nil
	}
	var manifest map[string]json.RawMessage
	var requireKeys []string
	requireTable := map[string]json.RawMessage{}
	packages := map[string]bool{}
	if composer {
		if text, ok := s.ReadText("composer.json"); ok {
			_ = json.Unmarshal([]byte(text), &manifest) // not an object: nothing, as in JavaScript
		}
		if keys, table, ok := orderedObject(manifest["require"]); ok {
			requireKeys, requireTable = keys, table
		}
		var dev map[string]json.RawMessage
		_ = json.Unmarshal(manifest["require-dev"], &dev)
		for k := range dev {
			packages[k] = true
		}
		for _, k := range requireKeys {
			packages[k] = true
		}
	}
	var framework *phpFramework
	for i := range phpFrameworks {
		if phpFrameworks[i].matches(s, packages) {
			framework = &phpFrameworks[i]
			break
		}
	}
	var fw phpPlan
	switch {
	case framework != nil:
		fw = framework.plan()
	case phpGenericPlan(s) != nil:
		fw = *phpGenericPlan(s)
	default:
		fw = phpPlan{what: "a PHP site", warnings: []string{"Couldn't find how to start it. Add a public/index.php, or set the start command by hand."}}
		if composer {
			fw.what = "a PHP project"
		}
	}

	var platformPHP, requirePHP any
	var config struct {
		Platform struct {
			PHP any `json:"php"`
		} `json:"platform"`
	}
	if json.Unmarshal(manifest["config"], &config) == nil {
		platformPHP = config.Platform.PHP
	}
	if raw, ok := requireTable["php"]; ok {
		_ = json.Unmarshal(raw, &requirePHP)
	}
	versionFile, _ := s.ReadText(".php-version")
	version, source := resolvePHPVersion(versionFile, platformPHP, requirePHP)
	minor := version
	if m := rubyMinor.FindString(version); m != "" {
		minor = m
	}
	install := []contract.Step{}
	if composer {
		install = append(install, contract.Step{Command: "composer", Args: []string{"install", "--no-interaction", "--prefer-dist", "--optimize-autoloader"}})
	}
	explanation := []string{"This is " + fw.what + "."}
	if composer {
		explanation = append(explanation, "Its packages are installed with Composer into the vendor folder.")
	}
	if source == "default" {
		explanation = append(explanation, "It runs on PHP "+version+" (the app doesn't ask for a version).")
	} else {
		explanation = append(explanation, "It runs on PHP "+version+" (from "+source+").")
	}
	if fw.start != nil {
		explanation = append(explanation, "It starts with: "+strings.Join(append([]string{fw.start.Command}, fw.start.Args...), " "))
	}
	warnings := append([]string{}, fw.warnings...)
	if composer && !s.Has("composer.lock") {
		warnings = append(warnings, "There's no composer.lock, so installs may pick newer package versions.")
	}
	supported := false
	for _, v := range SupportedPHPs {
		supported = supported || v == minor
	}
	if !supported {
		warnings = append(warnings, "PHP "+minor+" can't be downloaded here (only "+strings.Join(SupportedPHPs, ", ")+"). It runs on a PHP "+minor+" already on this computer, or in Docker.")
	}
	var missing []string
	for _, p := range requireKeys {
		if e := strings.ToLower(strings.TrimPrefix(p, "ext-")); strings.HasPrefix(p, "ext-") && !phpManagedExtensions[e] {
			missing = append(missing, e)
		}
	}
	if len(missing) > 0 {
		warnings = append(warnings, "It needs PHP extensions the downloaded PHP may not have ("+strings.Join(missing, ", ")+"). If the install stops on them, run it in Docker.")
	}
	build := fw.build
	if build == nil {
		build = []contract.Step{}
	}
	env := []contract.PlanEnvVar{}
	// Laravel reads its .env (made from .env.example by the setup step), so it asks for nothing.
	if framework == nil || framework.id != "laravel" {
		env = envFromExamples(s, phpManagedEnv)
	}
	plan := contract.Plan{Detector: "php", Runtime: &contract.PlanRuntime{Name: "php", Version: version, Source: "managed"},
		Install: install, Build: build, Start: fw.start, Workdir: ".", Ports: []contract.PlanPort{{Name: "web", Protocol: "http"}}, Env: env, Notes: explanation}
	if source == "default" {
		yes := true
		plan.Runtime.Flexible = &yes
	}
	if composer {
		pm := "composer"
		plan.PackageManager = &pm
	}
	if fw.start != nil {
		plan.HealthCheck = json.RawMessage(`{"type":"tcp","port":"web","intervalMs":10000,"timeoutMs":3000}`)
	}
	switch {
	case fw.start == nil:
		plan.Confidence = 0.3
	case !composer:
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
	var name string
	if json.Unmarshal(manifest["name"], &name) == nil {
		parts := strings.Split(name, "/")
		d.SuggestedName = strings.TrimSpace(parts[len(parts)-1])
	}
	return d
}
