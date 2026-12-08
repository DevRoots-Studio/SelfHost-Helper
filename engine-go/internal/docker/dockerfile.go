package docker

import (
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"regexp"
	"strconv"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

const (
	// StaticImage serves static sites (ADR-0025) inside containers.
	StaticImage = "nginx:1.27-alpine"
	staticRoot  = "/usr/share/nginx/html"
	appRoot     = "/app"
	// PlaceholderPort is where a container listens when its start command takes the port as an
	// argument.
	PlaceholderPort = 8000
	// UVVersion is the uv Python images install, the native runtime's release (ADR-0037).
	UVVersion = "0.12.24"
	// ComposerVersion is Composer in PHP images, the native runtime's release (ADR-0044).
	ComposerVersion = "2.11.2"
)

// DefaultDockerignore is what a generated image is built without, when the project has no
// .dockerignore of its own.
var DefaultDockerignore = strings.Join([]string{
	"# Written by SelfHost Helper for its generated Dockerfile; add a .dockerignore to the project to replace it.",
	"node_modules",
	".venv",
	"__pycache__",
	".selfhost",
	// .NET's restore state names the host's paths; the container restores its own.
	"**/obj",
	// Gems installed on the host, possibly for another platform; the image installs its own.
	"vendor/bundle",
	".bundle",
	".git",
	".env",
	".env.*",
	"*.log",
	".DS_Store",
	"",
}, "\n")

var versionPrefix = regexp.MustCompile(`^\d+\.\d+`)

// BaseImage is the image for a plan's runtime; plain Debian when the plan needs none. Java
// builds use the official Maven or Gradle image for the plan's tool and JDK.
func BaseImage(runtime *contract.PlanRuntime, packageManager string) (string, error) {
	if runtime == nil {
		return "debian:stable-slim", nil
	}
	if runtime.Source == "image" {
		return runtime.Name + ":" + runtime.Version, nil
	}
	v := runtime.Version
	switch runtime.Name {
	case "node":
		return "node:" + v + "-slim", nil
	case "bun":
		return "oven/bun:" + v + "-slim", nil
	case "python":
		return "python:" + v + "-slim", nil
	case "go":
		return "golang:" + v, nil
	case "java":
		// Fully named: Podman only resolves short names it has an alias for, and these have none.
		tool, version, _ := strings.Cut(packageManager, "@")
		const hub = "docker.io/library"
		if tool == "maven" && version != "" {
			return hub + "/maven:" + version + "-eclipse-temurin-" + v, nil
		}
		if tool == "gradle" && version != "" {
			return hub + "/gradle:" + version + "-jdk" + v, nil
		}
		return hub + "/eclipse-temurin:" + v + "-jdk", nil
	case "dotnet":
		return "mcr.microsoft.com/dotnet/sdk:" + v, nil
	case "rust":
		if strings.HasPrefix(v, "nightly") {
			return "docker.io/rustlang/rust:nightly", nil
		}
		if versionPrefix.MatchString(v) {
			return "docker.io/library/rust:" + v, nil
		}
		return "docker.io/library/rust:1", nil
	case "php":
		return "docker.io/library/php:" + v + "-cli", nil
	case "ruby":
		return "docker.io/library/ruby:" + v, nil
	}
	return "", fmt.Errorf("Docker images for %s aren't supported yet", runtime.Name)
}

// jsonArray is JavaScript's JSON.stringify of a string array (no HTML escaping).
func jsonArray(args []string) string {
	var b strings.Builder
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if args == nil {
		args = []string{}
	}
	_ = enc.Encode(args)
	return strings.TrimSuffix(b.String(), "\n")
}

// posix joins as path.posix.join does (backslashes read as slashes).
func posix(parts ...string) string {
	for i, p := range parts {
		parts[i] = strings.ReplaceAll(p, `\`, "/")
	}
	joined := path.Join(parts...)
	if joined == "" {
		return "."
	}
	return joined
}

// command is exec form: no shell between the plan and the process (06-security), unless asked.
func command(step contract.Step) string {
	if step.Shell != nil && *step.Shell {
		return jsonArray([]string{"sh", "-c", strings.Join(append([]string{step.Command}, step.Args...), " ")})
	}
	return jsonArray(append([]string{step.Command}, step.Args...))
}

func packageManagerSetup(plan contract.Plan, workdir string) []string {
	pm := ""
	if plan.PackageManager != nil {
		pm = *plan.PackageManager
	}
	runtime := ""
	if plan.Runtime != nil {
		runtime = plan.Runtime.Name
	}
	if runtime == "php" && pm == "composer" {
		return []string{
			"COPY --from=docker.io/library/composer:" + ComposerVersion + " /usr/bin/composer /usr/local/bin/composer",
			"RUN apt-get update && apt-get install -y --no-install-recommends git unzip \\",
			"    && rm -rf /var/lib/apt/lists/*",
			"ENV COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1",
		}
	}
	if runtime == "python" {
		venv := posix(workdir, ".venv")
		return []string{
			"RUN " + jsonArray([]string{"pip", "install", "--no-cache-dir", "uv==" + UVVersion}),
			"ENV UV_NO_MANAGED_PYTHON=1 UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_NO_CACHE=1 \\",
			"    PYTHONUNBUFFERED=1 VIRTUAL_ENV=" + venv + " PATH=" + venv + "/bin:$PATH",
		}
	}
	if runtime != "node" || pm == "" {
		return nil
	}
	name, version, hasVersion := strings.Cut(pm, "@")
	if name == "pnpm" {
		if !hasVersion {
			version = "latest"
		}
		return []string{"RUN " + jsonArray([]string{"npm", "install", "--global", "--force", "pnpm@" + version})}
	}
	// Yarn 2+ is only distributed through corepack; Yarn 1 is already in the image.
	if name == "yarn" && version != "" {
		if major, err := strconv.ParseFloat(strings.Split(version, ".")[0], 64); err == nil && major >= 2 {
			return []string{"RUN " + jsonArray([]string{"corepack", "enable"})}
		}
	}
	return nil
}

func stepLines(workdir string, steps []contract.Step) []string {
	var lines []string
	for _, step := range steps {
		if step.Cwd != nil && *step.Cwd != "" {
			lines = append(lines, "WORKDIR "+posix(workdir, *step.Cwd))
		}
		lines = append(lines, "RUN "+command(step))
		if step.Cwd != nil && *step.Cwd != "" {
			lines = append(lines, "WORKDIR "+workdir)
		}
	}
	return lines
}

func usesPlaceholders(args []string) bool {
	for _, a := range args {
		if strings.Contains(a, "${PORT}") || strings.Contains(a, "${HOST}") {
			return true
		}
	}
	return false
}

// Generated is a Dockerfile made from a plan, and the port its container listens on when the
// image fixes it (nginx: 80); 0 when it's the PORT setting.
type Generated struct {
	Dockerfile string
	FixedPort  int
}

// GenerateDockerfile makes a Dockerfile from a driver-agnostic plan (ADR-0012): the plan's
// runtime image, its install and build steps, and its start command. Static sites are built,
// then served by nginx.
func GenerateDockerfile(plan contract.Plan) (Generated, error) {
	wd := plan.Workdir
	if wd == "" {
		wd = "."
	}
	workdir := posix(appRoot, wd)
	header := []string{"# syntax=docker/dockerfile:1", "# Generated by SelfHost Helper from the app's plan."}
	steps := append(append([]contract.Step{}, plan.Install...), plan.Build...)
	pm := ""
	if plan.PackageManager != nil {
		pm = *plan.PackageManager
	}
	cd := []string{}
	if workdir != appRoot {
		cd = []string{"WORKDIR " + workdir}
	}
	lines := func(groups ...[]string) string {
		var all []string
		for _, g := range groups {
			all = append(all, g...)
		}
		return strings.Join(all, "\n")
	}

	if plan.Start == nil && plan.StaticOutput != nil {
		output := posix(workdir, *plan.StaticOutput)
		if len(steps) == 0 {
			return Generated{Dockerfile: lines(header, []string{
				"FROM " + StaticImage,
				"COPY " + posix(wd, *plan.StaticOutput) + " " + staticRoot,
				"EXPOSE 80", "",
			}), FixedPort: 80}, nil
		}
		base, err := BaseImage(plan.Runtime, pm)
		if err != nil {
			return Generated{}, err
		}
		return Generated{Dockerfile: lines(header,
			[]string{"FROM " + base + " AS build", "WORKDIR " + appRoot, "COPY . ."},
			packageManagerSetup(plan, workdir), cd, stepLines(workdir, steps),
			[]string{"", "FROM " + StaticImage, "COPY --from=build " + output + " " + staticRoot, "EXPOSE 80", ""},
		), FixedPort: 80}, nil
	}

	if plan.Start == nil {
		return Generated{}, errors.New("The plan has no start command and no static files to serve")
	}
	base, err := BaseImage(plan.Runtime, pm)
	if err != nil {
		return Generated{}, err
	}
	// ${HOST}/${PORT} in the start command: bind every interface on a known port.
	placeholders := usesPlaceholders(plan.Start.Args)
	port := PlaceholderPort
	if len(plan.Ports) > 0 && plan.Ports[0].Target != nil {
		port = *plan.Ports[0].Target
	}
	start := *plan.Start
	if placeholders {
		start.Args, _ = native.FillPlaceholders(plan.Start.Args, "0.0.0.0", strconv.Itoa(port))
	}
	var tail []string
	if plan.Runtime != nil && plan.Runtime.Name == "node" {
		tail = append(tail, "ENV NODE_ENV=production")
	}
	if plan.Start.Cwd != nil && *plan.Start.Cwd != "" {
		tail = append(tail, "WORKDIR "+posix(workdir, *plan.Start.Cwd))
	}
	if placeholders {
		tail = append(tail, "EXPOSE "+strconv.Itoa(port))
	}
	tail = append(tail, "CMD "+command(start), "")
	out := Generated{Dockerfile: lines(header,
		[]string{"FROM " + base, "WORKDIR " + appRoot, "COPY . ."},
		packageManagerSetup(plan, workdir), cd, stepLines(workdir, steps), tail)}
	if placeholders {
		out.FixedPort = port
	}
	return out, nil
}

var exposeLine = regexp.MustCompile(`(?im)^\s*EXPOSE\s+(\d+)`)

// ExposedPort is a Dockerfile's first EXPOSE port; 0 when it has none.
func ExposedPort(dockerfile string) int {
	if m := exposeLine.FindStringSubmatch(dockerfile); m != nil {
		n, _ := strconv.Atoi(m[1])
		return n
	}
	return 0
}
