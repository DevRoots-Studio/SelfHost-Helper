package docker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Context is what a deployment hands the driver.
type Context struct {
	WorkspaceID, ServiceID, DeploymentID string
	SourceRoot                           string
	Env                                  map[string]string
	RestartPolicy                        string
	Log                                  func(line, stream string)
}

func (c Context) log(line string) {
	if c.Log != nil {
		c.Log(line, "system")
	}
}

// Limits are a container's CPU and memory caps (ADR-0030); zero is none.
type Limits struct {
	CPUs        float64
	MemoryBytes int64
}

// Image is a ready-made image a plan runs (a database, ADR-0053).
type Image struct {
	Name     string   `json:"name"`
	Port     int      `json:"port"`
	DataPath string   `json:"dataPath,omitempty"`
	Args     []string `json:"args,omitempty"`
}

// Artifact is what Prepare hands to Start: the TypeScript engine's ImageSpec.
type Artifact struct {
	Image string `json:"image"`
	// ContainerPort is the port inside the container when the image fixes it; else PORT.
	ContainerPort *int     `json:"containerPort"`
	DataPath      string   `json:"dataPath,omitempty"`
	Args          []string `json:"args,omitempty"`
}

const label = "selfhost"

var restart = map[string]string{"never": "no", "on-failure": "on-failure",
	// Not "always": a container the user stopped stays stopped when Docker restarts.
	"always": "unless-stopped"}

var unsafeName = regexp.MustCompile(`[^a-z0-9_.-]`)

func safe(id string) string { return unsafeName.ReplaceAllString(strings.ToLower(id), "-") }

// ContainerName is the container a service runs in.
func ContainerName(serviceID string) string { return "selfhost-" + safe(serviceID) }

// ImageName is the image a deployment builds.
func ImageName(serviceID, deploymentID string) string {
	tag := safe(deploymentID)
	if tag == "" {
		tag = "latest"
	}
	return "selfhost/" + safe(serviceID) + ":" + tag
}

// VolumeName is the Docker volume a service's data lives in.
func VolumeName(serviceID string) string { return "selfhost-" + serviceID + "-data" }

func firstLine(text string) string {
	for _, l := range strings.Split(text, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			return l
		}
	}
	return ""
}

func inside(root, relative string) (string, error) {
	resolved := filepath.Join(root, relative)
	rel, err := filepath.Rel(root, resolved)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(relative) {
		return "", fmt.Errorf("%q is outside the project folder", relative)
	}
	return resolved, nil
}

// Driver runs apps as containers: Prepare builds an image from the project's own Dockerfile or
// one made from the plan (or pulls a ready-made one); Start runs it with the service's
// settings, port and limits. One container per service, named after it and labelled, so an
// engine restart finds it again.
type Driver struct {
	CLI *CLI
	// TempDir holds generated Dockerfiles while building (the OS temp folder when empty).
	TempDir string
}

// Prepare builds or pulls the app's image.
func (d *Driver) Prepare(ctx context.Context, c Context, plan contract.Plan) (*Artifact, error) {
	stream := func(line, s string) {
		if c.Log != nil {
			c.Log(line, s)
		}
	}
	if len(plan.Image) > 0 && string(plan.Image) != "null" {
		var img Image
		if err := json.Unmarshal(plan.Image, &img); err != nil || img.Name == "" {
			return nil, errors.New("the plan's image isn't readable")
		}
		c.log("Getting " + img.Name)
		code, err := d.CLI.Stream(ctx, []string{"pull", img.Name}, stream, Options{Timeout: 30 * time.Minute})
		if err != nil {
			return nil, err
		}
		if code != 0 {
			return nil, fmt.Errorf("Docker couldn't get %s (exit code %d)", img.Name, code)
		}
		port := img.Port
		return &Artifact{Image: img.Name, ContainerPort: &port, DataPath: img.DataPath, Args: img.Args}, nil
	}
	workdir, err := inside(c.SourceRoot, plan.Workdir)
	if err != nil {
		return nil, err
	}
	image := ImageName(c.ServiceID, c.DeploymentID)
	own := filepath.Join(workdir, "Dockerfile")
	var dockerfile, buildContext, scratch string
	var containerPort *int
	if content, err := os.ReadFile(own); err == nil {
		// The project's own Dockerfile wins (the "advanced" escape hatch of ADR-0012).
		c.log("Building with the project's Dockerfile")
		dockerfile, buildContext = own, workdir
		if p := ExposedPort(string(content)); p != 0 {
			containerPort = &p
		}
	} else {
		generated, err := GenerateDockerfile(plan)
		if err != nil {
			return nil, err
		}
		if scratch, err = os.MkdirTemp(d.TempDir, "selfhost-docker-"); err != nil {
			return nil, err
		}
		defer os.RemoveAll(scratch)
		dockerfile = filepath.Join(scratch, "Dockerfile")
		if err := os.WriteFile(dockerfile, []byte(generated.Dockerfile), 0o644); err != nil {
			return nil, err
		}
		// A Dockerfile-specific ignore file applies only when the project has no .dockerignore.
		if _, err := os.Stat(filepath.Join(c.SourceRoot, ".dockerignore")); err != nil {
			if err := os.WriteFile(dockerfile+".dockerignore", []byte(DefaultDockerignore), 0o644); err != nil {
				return nil, err
			}
		}
		c.log("Building with a Dockerfile made from the app's plan:")
		for _, line := range strings.Split(strings.TrimRight(generated.Dockerfile, " \t\r\n"), "\n") {
			c.log("  " + line)
		}
		buildContext = c.SourceRoot
		if generated.FixedPort != 0 {
			containerPort = &generated.FixedPort
		}
	}
	code, err := d.CLI.Stream(ctx, []string{"build", "--file", dockerfile, "--tag", image,
		"--label", label + ".service=" + c.ServiceID, "--label", label + ".deployment=" + c.DeploymentID,
		buildContext}, stream, Options{Timeout: time.Hour})
	if err != nil {
		return nil, err
	}
	if code != 0 {
		return nil, fmt.Errorf("The Docker build failed (exit code %d)", code)
	}
	return &Artifact{Image: image, ContainerPort: containerPort}, nil
}

// Start runs the image as the service's container, replacing any it had.
func (d *Driver) Start(ctx context.Context, c Context, a *Artifact, limits *Limits) error {
	name := ContainerName(c.ServiceID)
	_, _ = d.CLI.Run(ctx, []string{"rm", "--force", name}, Options{})
	hostPort := 0
	if p, err := strconv.Atoi(c.Env["PORT"]); err == nil {
		hostPort = p
	}
	containerPort := hostPort
	if a.ContainerPort != nil {
		containerPort = *a.ContainerPort
	}
	// Values travel in docker's environment, not its arguments, so secrets never show up in the
	// process list.
	env := map[string]string{}
	for k, v := range c.Env {
		env[k] = v
	}
	if containerPort != 0 {
		env["PORT"] = strconv.Itoa(containerPort)
	}
	keys := make([]string, 0, len(env))
	for k := range env {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	policy := restart[c.RestartPolicy]
	if policy == "" {
		policy = "on-failure"
	}
	args := []string{"run", "--detach", "--name", name,
		"--label", label + ".service=" + c.ServiceID,
		"--label", label + ".workspace=" + c.WorkspaceID,
		"--label", label + ".deployment=" + c.DeploymentID,
		"--restart", policy}
	for _, k := range keys {
		args = append(args, "--env", k)
	}
	// Only this computer reaches the app, as with native apps; tunnels and remote access
	// publish it further.
	if hostPort != 0 && containerPort != 0 {
		args = append(args, "--publish", fmt.Sprintf("127.0.0.1:%d:%d", hostPort, containerPort))
	}
	if limits != nil && limits.MemoryBytes > 0 {
		args = append(args, fmt.Sprintf("--memory=%d", limits.MemoryBytes), fmt.Sprintf("--memory-swap=%d", limits.MemoryBytes))
	}
	if limits != nil && limits.CPUs > 0 {
		args = append(args, "--cpus="+strconv.FormatFloat(limits.CPUs, 'f', -1, 64))
	}
	if a.DataPath != "" {
		args = append(args, "--volume", VolumeName(c.ServiceID)+":"+a.DataPath)
	}
	args = append(append(args, a.Image), a.Args...)
	result, err := d.CLI.Run(ctx, args, Options{Env: env})
	if err != nil {
		return err
	}
	if result.ExitCode != 0 {
		reason := firstLine(result.Stderr)
		if regexp.MustCompile(`(?i)port is already allocated|address already in use`).MatchString(reason) {
			return fmt.Errorf("Port %d is already in use on this computer", hostPort)
		}
		if reason == "" {
			reason = fmt.Sprintf("exit code %d", result.ExitCode)
		}
		return fmt.Errorf("Docker couldn't start the app: %s", reason)
	}
	var notes []string
	if limits != nil && limits.CPUs > 0 {
		notes = append(notes, strconv.FormatFloat(limits.CPUs, 'f', -1, 64)+" CPU")
	}
	if limits != nil && limits.MemoryBytes > 0 {
		notes = append(notes, fmt.Sprintf("%d MB memory", int64(math.Round(float64(limits.MemoryBytes)/1024/1024))))
	}
	note := ""
	if len(notes) > 0 {
		note = " (limited to " + strings.Join(notes, ", ") + ")"
	}
	c.log("Started container " + name + note)
	return nil
}

var noSuchContainer = regexp.MustCompile(`(?i)no such container`)

// Stop stops a service's container; one that isn't there is already stopped.
func (d *Driver) Stop(serviceID string, grace time.Duration) error {
	seconds := int(math.Max(1, math.Ceil(grace.Seconds())))
	result, err := d.CLI.Run(context.Background(), []string{"stop", "--time", strconv.Itoa(seconds), ContainerName(serviceID)},
		Options{Timeout: grace + 30*time.Second})
	if err != nil {
		return err
	}
	if result.ExitCode != 0 && !noSuchContainer.MatchString(result.Stderr) {
		return fmt.Errorf("Docker couldn't stop the app: %s", firstLine(result.Stderr))
	}
	return nil
}

var noSuchObject = regexp.MustCompile(`(?i)no such (object|container)`)

// Status is one service's container status ("stopped" when there's none).
func (d *Driver) Status(serviceID string) (string, error) {
	result, err := d.CLI.Run(context.Background(), []string{"inspect", "--format", "{{json .State}}", ContainerName(serviceID)}, Options{})
	if err != nil {
		return "unknown", err
	}
	if result.ExitCode != 0 {
		if noSuchObject.MatchString(result.Stderr) {
			return "stopped", nil
		}
		return "unknown", nil
	}
	return ParseState(result.Stdout), nil
}

// Statuses is every app container's status, by service id. Containers of any workspace count:
// the runner keeps only those of services that run in Docker.
func (d *Driver) Statuses(ctx context.Context) (map[string]string, error) {
	result, err := d.CLI.Run(ctx, []string{"ps", "--all", "--filter", "label=" + label + ".workspace",
		"--format", `{{.Label "` + label + `.service"}}` + "\t{{.State}}\t{{.Status}}"}, Options{Timeout: 10 * time.Second})
	if err != nil {
		return nil, err
	}
	if result.ExitCode != 0 {
		return nil, fmt.Errorf("Docker couldn't list the apps: %s", firstLine(result.Stderr))
	}
	out := map[string]string{}
	for _, line := range strings.Split(result.Stdout, "\n") {
		if id, status, ok := ParsePsLine(line); ok {
			out[id] = status
		}
	}
	return out, nil
}

// FollowLogs copies a container's output, from since on, until ctx ends or the container goes.
func (d *Driver) FollowLogs(ctx context.Context, serviceID string, since time.Time, onChunk func(LogChunk)) {
	_, _ = d.CLI.Stream(ctx, []string{"logs", "--follow", "--timestamps", "--since",
		since.UTC().Format("2006-01-02T15:04:05.000Z"), ContainerName(serviceID)},
		func(line, stream string) {
			if chunk, ok := ParseLogLine(line, stream, time.Now()); ok {
				onChunk(chunk)
			}
		}, Options{Timeout: math.MaxInt64})
}

// Forget removes what the driver kept for a service: its container and images, and its data
// volume when asked.
func (d *Driver) Forget(ctx context.Context, serviceID string, data bool) {
	_, _ = d.CLI.Run(ctx, []string{"rm", "--force", ContainerName(serviceID)}, Options{})
	images, err := d.CLI.Run(ctx, []string{"images", "--quiet", "--filter", "label=" + label + ".service=" + serviceID}, Options{})
	if err == nil {
		seen := map[string]bool{}
		args := []string{"rmi", "--force"}
		for _, l := range strings.Split(images.Stdout, "\n") {
			if l = strings.TrimSpace(l); l != "" && !seen[l] {
				seen[l] = true
				args = append(args, l)
			}
		}
		if len(seen) > 0 {
			_, _ = d.CLI.Run(ctx, args, Options{})
		}
	}
	if data {
		_, _ = d.CLI.Run(ctx, []string{"volume", "rm", "--force", VolumeName(serviceID)}, Options{})
	}
}

// ContainerSample is one reading of an app's container: its status, start and restarts, and
// CPU and memory when Docker reported them (unknown is never zero, ADR-0030).
type ContainerSample struct {
	Status    string
	StartedAt *int64 // Unix milliseconds
	Restarts  int
	Sample
}

// SampleAll is one sample of every app container of a workspace, by service id.
func (d *Driver) SampleAll(ctx context.Context, workspaceID string) (map[string]*ContainerSample, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	list, err := d.CLI.Run(ctx, []string{"ps", "--all", "--filter", "label=" + label + ".workspace=" + workspaceID,
		"--format", "{{.ID}}\t" + `{{.Label "` + label + `.service"}}` + "\t{{.State}}\t{{.Status}}"}, Options{})
	if err != nil {
		return nil, err
	}
	if list.ExitCode != 0 {
		return nil, fmt.Errorf("Docker couldn't list the apps: %s", firstLine(list.Stderr))
	}
	samples := map[string]*ContainerSample{}
	byID := map[string]*ContainerSample{}
	var ids []string
	for _, line := range strings.Split(list.Stdout, "\n") {
		id, rest, _ := strings.Cut(strings.TrimSpace(line), "\t")
		if id == "" {
			continue
		}
		serviceID, status, ok := ParsePsLine(rest)
		if !ok {
			continue
		}
		sample := &ContainerSample{Status: status}
		samples[serviceID] = sample
		if status == "running" || status == "degraded" {
			byID[id] = sample
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return samples, nil
	}
	find := func(id string) *ContainerSample {
		if s := byID[id]; s != nil {
			return s
		}
		if len(id) > 12 {
			return byID[id[:12]]
		}
		return nil
	}
	var inspect, stats Result
	var inspectErr, statsErr error
	done := make(chan struct{})
	go func() {
		defer close(done)
		inspect, inspectErr = d.CLI.Run(ctx, append([]string{"inspect", "--format", "{{.Id}}\t{{.State.StartedAt}}\t{{.RestartCount}}"}, ids...), Options{})
	}()
	stats, statsErr = d.CLI.Run(ctx, append([]string{"stats", "--no-stream", "--format", "{{json .}}"}, ids...), Options{})
	<-done
	if inspectErr == nil {
		for _, line := range strings.Split(inspect.Stdout, "\n") {
			parts := strings.Split(strings.TrimSpace(line), "\t")
			sample := find(parts[0])
			if parts[0] == "" || sample == nil {
				continue
			}
			if len(parts) > 1 {
				if t, err := time.Parse(time.RFC3339Nano, parts[1]); err == nil && t.UnixMilli() > 0 {
					ms := t.UnixMilli()
					sample.StartedAt = &ms
				}
			}
			if len(parts) > 2 {
				sample.Restarts, _ = strconv.Atoi(strings.TrimSpace(parts[2]))
			}
		}
	}
	// Unknown, never zero: a container missing from the stats keeps only its status.
	if statsErr == nil {
		for _, line := range strings.Split(stats.Stdout, "\n") {
			if strings.TrimSpace(line) == "" {
				continue
			}
			if sample := find(StatsContainerID(line)); sample != nil {
				sample.Sample = ParseStats(line)
			}
		}
	}
	return samples, nil
}
