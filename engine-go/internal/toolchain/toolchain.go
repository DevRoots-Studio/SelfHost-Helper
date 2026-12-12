// Package toolchain knows the host (ADR-0015, 10-toolchain): which tools are installed, signed in
// and running, and so which features are ready. It checks at startup, on demand, and every few
// minutes.
package toolchain

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tools"
)

// Fix is how to make a missing or broken capability work.
type Fix struct {
	Kind     string `json:"kind"`
	Tool     string `json:"tool,omitempty"`
	Provider string `json:"provider,omitempty"`
	Service  string `json:"service,omitempty"`
	Setting  string `json:"setting,omitempty"`
	URL      string `json:"url,omitempty"`
}

// Capability is one thing the host can or can't do: a tool, or a state of one.
type Capability struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	State     string `json:"state"` // available | degraded | missing | error
	Source    string `json:"source,omitempty"`
	Path      string `json:"path,omitempty"`
	Version   string `json:"version,omitempty"`
	Detail    string `json:"detail,omitempty"`
	Fixes     []Fix  `json:"fixes"`
	CheckedAt int64  `json:"checkedAt"`
}

// Feature is a feature's state from the capabilities it declares.
type Feature struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	State   string   `json:"state"` // ready | degraded | unavailable
	Missing []string `json:"missing"`
	Fixes   []Fix    `json:"fixes"`
}

// Toolchain is the whole map.
type Toolchain struct {
	Capabilities []Capability `json:"capabilities"`
	Features     []Feature    `json:"features"`
	CheckedAt    *int64       `json:"checkedAt"`
}

func docs(url string) Fix { return Fix{Kind: "open-docs", URL: url} }

type runFn func(ctx context.Context, file string, args []string, timeout time.Duration) (tools.Result, error)

type spec struct {
	id, label string
	binaries  []string
	version   []string
	managed   string // relative to <dataDir>/tools; preferred over the system's
	fixes     []Fix
	deep      func(ctx context.Context, file string, run runFn) []Capability
}

func exe(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}

func specs() []spec {
	python := []string{"python3", "python"}
	if runtime.GOOS == "windows" {
		python = []string{"python", "python3"}
	}
	return []spec{
		{id: "git", label: "Git", binaries: []string{"git"}, version: []string{"--version"}, fixes: []Fix{docs("https://git-scm.com/downloads")}},
		{id: "gh", label: "GitHub CLI", binaries: []string{"gh"}, version: []string{"--version"}, fixes: []Fix{docs("https://cli.github.com/")}, deep: ghAuth},
		{id: "docker", label: "Docker", binaries: []string{"docker"}, version: []string{"--version"}, fixes: []Fix{docs("https://docs.docker.com/get-started/get-docker/")}, deep: dockerEngine},
		{id: "kubectl", label: "kubectl", binaries: []string{"kubectl"}, version: []string{"version", "--client"}, fixes: []Fix{docs("https://kubernetes.io/docs/tasks/tools/")}, deep: kubeContext},
		{id: "cloudflared", label: "cloudflared", binaries: []string{"cloudflared"}, version: []string{"--version"},
			managed: filepath.Join("cloudflared", exe("cloudflared")), fixes: []Fix{{Kind: "install-managed", Tool: "cloudflared"}}},
		{id: "tailscale", label: "Tailscale", binaries: []string{"tailscale"}, version: []string{"version"}, fixes: []Fix{docs("https://tailscale.com/download")}, deep: tailscaleUp},
		{id: "ripgrep", label: "ripgrep", binaries: []string{"rg"}, version: []string{"--version"}, fixes: []Fix{docs("https://github.com/BurntSushi/ripgrep#installation")}},
		{id: "runtime.node", label: "Node.js", binaries: []string{"node"}, version: []string{"--version"}, fixes: []Fix{{Kind: "install-managed", Tool: "node"}}},
		{id: "runtime.bun", label: "Bun", binaries: []string{"bun"}, version: []string{"--version"}, fixes: []Fix{docs("https://bun.sh/docs/installation")}},
		{id: "runtime.python", label: "Python", binaries: python, version: []string{"--version"}, fixes: []Fix{docs("https://www.python.org/downloads/")}},
		{id: "pm.npm", label: "npm", binaries: []string{"npm"}, version: []string{"--version"}, fixes: []Fix{docs("https://docs.npmjs.com/downloading-and-installing-node-js-and-npm")}},
		{id: "pm.pnpm", label: "pnpm", binaries: []string{"pnpm"}, version: []string{"--version"}, fixes: []Fix{docs("https://pnpm.io/installation")}},
		{id: "pm.yarn", label: "Yarn", binaries: []string{"yarn"}, version: []string{"--version"}, fixes: []Fix{docs("https://yarnpkg.com/getting-started/install")}},
	}
}

type featureSpec struct {
	id, label    string
	requires     []string
	optional     []string
	autoInstalls []string // required capabilities the feature downloads itself: missing ones don't block
}

var features = []featureSpec{
	{id: "apps.node", label: "Node.js apps", requires: []string{"runtime.node"}, autoInstalls: []string{"runtime.node"}},
	{id: "tunnels.cloudflare", label: "Public links (Cloudflare tunnels)", requires: []string{"cloudflared"}, autoInstalls: []string{"cloudflared"}},
	{id: "git", label: "Apps from Git", requires: []string{"git"}},
	// Without gh, GitHub works through its API after signing in in the app (10-toolchain).
	{id: "github", label: "GitHub", requires: []string{"git"}, optional: []string{"gh.authenticated"}},
	{id: "docker", label: "Docker apps", requires: []string{"docker", "docker.engine"}},
	{id: "kubernetes", label: "Kubernetes", requires: []string{"kubectl", "k8s.context"}},
	{id: "search", label: "Fast search in files", optional: []string{"ripgrep"}},
}

var versionPattern = regexp.MustCompile(`(\d+\.\d+(?:\.\d+)?)`)

// ParseVersion is the first dotted number in a tool's output: `git version 2.47.1.windows.1` → 2.47.1.
func ParseVersion(output string) string {
	if m := versionPattern.FindStringSubmatch(output); m != nil {
		return m[1]
	}
	return ""
}

func firstLine(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	return strings.TrimSpace(line)
}

func ghAuth(ctx context.Context, file string, run runFn) []Capability {
	label := "Signed in to GitHub (gh)"
	result, err := run(ctx, file, []string{"auth", "status", "--hostname", "github.com"}, 10*time.Second)
	text := result.Stdout + "\n" + result.Stderr
	if err == nil && result.ExitCode == 0 {
		c := Capability{ID: "gh.authenticated", Label: label, State: "available", Fixes: []Fix{}}
		if m := regexp.MustCompile(`account (\S+)`).FindStringSubmatch(text); m != nil {
			c.Detail = "Signed in as " + m[1]
		} else if m := regexp.MustCompile(`as (\S+)`).FindStringSubmatch(text); m != nil {
			c.Detail = "Signed in as " + m[1]
		}
		return []Capability{c}
	}
	return []Capability{{ID: "gh.authenticated", Label: label, State: "missing", Detail: "Not signed in to GitHub",
		Fixes: []Fix{{Kind: "sign-in", Provider: "github"}}}}
}

func dockerEngine(ctx context.Context, file string, run runFn) []Capability {
	label := "Docker engine"
	// `version` rather than `info`: Podman's docker command has no `.ServerVersion` in `info`, but
	// both answer `.Server.Version`, and both fail when the engine isn't running.
	result, err := run(ctx, file, []string{"version", "--format", "{{.Server.Version}}"}, 15*time.Second)
	version := strings.TrimSpace(result.Stdout)
	if err == nil && result.ExitCode == 0 && version != "" {
		return []Capability{{ID: "docker.engine", Label: label, State: "available", Version: version, Fixes: []Fix{}}}
	}
	if tools.ClassifyOutput(result.Stderr) == "permission" {
		return []Capability{{ID: "docker.engine", Label: label, State: "error",
			Detail: "No permission to use Docker. Add this user to the docker group, then sign in again.",
			Fixes:  []Fix{docs("https://docs.docker.com/engine/install/linux-postinstall/")}}}
	}
	return []Capability{{ID: "docker.engine", Label: label, State: "missing", Detail: "Docker is installed but not running",
		Fixes: []Fix{{Kind: "start-service", Service: "docker"}}}}
}

func kubeContext(ctx context.Context, file string, run runFn) []Capability {
	label := "Kubernetes cluster"
	result, err := run(ctx, file, []string{"config", "current-context"}, 10*time.Second)
	if c := strings.TrimSpace(result.Stdout); err == nil && result.ExitCode == 0 && c != "" {
		return []Capability{{ID: "k8s.context", Label: label, State: "available", Detail: "Context " + c, Fixes: []Fix{}}}
	}
	return []Capability{{ID: "k8s.context", Label: label, State: "missing", Detail: "No Kubernetes cluster is configured",
		Fixes: []Fix{{Kind: "configure", Setting: "kubeconfig"}}}}
}

func tailscaleUp(ctx context.Context, file string, run runFn) []Capability {
	label := "Connected to Tailscale"
	result, _ := run(ctx, file, []string{"status", "--json"}, 10*time.Second)
	var status struct {
		BackendState string
		Self         struct{ DNSName string }
	}
	_ = json.Unmarshal([]byte(result.Stdout), &status)
	if status.BackendState == "Running" {
		c := Capability{ID: "tailscale.up", Label: label, State: "available", Fixes: []Fix{}}
		c.Detail = strings.TrimSuffix(status.Self.DNSName, ".")
		return []Capability{c}
	}
	if status.BackendState == "NeedsLogin" {
		return []Capability{{ID: "tailscale.up", Label: label, State: "missing", Detail: "Not signed in to Tailscale",
			Fixes: []Fix{{Kind: "sign-in", Provider: "tailscale"}}}}
	}
	return []Capability{{ID: "tailscale.up", Label: label, State: "missing", Detail: "Tailscale isn't running",
		Fixes: []Fix{{Kind: "start-service", Service: "tailscale"}}}}
}

// Service checks the host's tools.
type Service struct {
	DataDir string
	Log     func(string)
	run     runFn

	mu           sync.Mutex
	capabilities []Capability
	checkedAt    *int64
	inflight     chan struct{}
}

func defaultRun(ctx context.Context, file string, args []string, timeout time.Duration) (tools.Result, error) {
	return tools.Run(ctx, file, args, tools.Options{Timeout: timeout})
}

// Start checks in the background now and every 10 minutes until ctx ends.
func (s *Service) Start(ctx context.Context) {
	go func() {
		ticker := time.NewTicker(10 * time.Minute)
		defer ticker.Stop()
		for {
			s.Refresh(ctx)
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	}()
}

// Get is the current map, waiting for the first check when none has finished.
func (s *Service) Get(ctx context.Context) Toolchain {
	s.mu.Lock()
	checked := s.checkedAt != nil
	s.mu.Unlock()
	if !checked {
		return s.Refresh(ctx)
	}
	return s.snapshot()
}

// Refresh checks every tool again; concurrent calls share one check.
func (s *Service) Refresh(ctx context.Context) Toolchain {
	s.mu.Lock()
	if s.inflight == nil {
		done := make(chan struct{})
		s.inflight = done
		go func() {
			s.check(context.WithoutCancel(ctx))
			s.mu.Lock()
			s.inflight = nil
			s.mu.Unlock()
			close(done)
		}()
	}
	wait := s.inflight
	s.mu.Unlock()
	<-wait
	return s.snapshot()
}

func (s *Service) snapshot() Toolchain {
	s.mu.Lock()
	defer s.mu.Unlock()
	caps := append([]Capability{}, s.capabilities...)
	byID := map[string]Capability{}
	for _, c := range caps {
		byID[c.ID] = c
	}
	out := Toolchain{Capabilities: caps, CheckedAt: s.checkedAt}
	for _, f := range features {
		out.Features = append(out.Features, featureStatus(f, byID))
	}
	return out
}

func usable(c Capability, ok bool) bool {
	return ok && (c.State == "available" || c.State == "degraded")
}

func featureStatus(f featureSpec, caps map[string]Capability) Feature {
	var blocking, optional []string
	degraded := false
	for _, id := range f.requires {
		c, ok := caps[id]
		if !usable(c, ok) && !contains(f.autoInstalls, id) {
			blocking = append(blocking, id)
		}
		if ok && c.State == "degraded" {
			degraded = true
		}
	}
	for _, id := range f.optional {
		if c, ok := caps[id]; !usable(c, ok) {
			optional = append(optional, id)
		}
	}
	missing := append(append([]string{}, blocking...), optional...)
	fixes := []Fix{}
	seen := map[Fix]bool{}
	for _, id := range missing {
		for _, fix := range caps[id].Fixes {
			if !seen[fix] {
				seen[fix] = true
				fixes = append(fixes, fix)
			}
		}
	}
	state := "ready"
	switch {
	case len(blocking) > 0:
		state = "unavailable"
	case len(optional) > 0 || degraded:
		state = "degraded"
	}
	return Feature{ID: f.id, Label: f.label, State: state, Missing: missing, Fixes: fixes}
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func (s *Service) check(ctx context.Context) {
	run := s.run
	if run == nil {
		run = defaultRun
	}
	started := time.Now()
	list := specs()
	results := make([][]Capability, len(list))
	var wg sync.WaitGroup
	for i, sp := range list {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results[i] = s.probe(ctx, sp, run)
		}()
	}
	wg.Wait()
	at := time.Now().UnixMilli()
	var next []Capability
	for _, r := range results {
		for _, c := range r {
			c.CheckedAt = at
			next = append(next, c)
		}
	}
	s.mu.Lock()
	before := map[string]Capability{}
	for _, c := range s.capabilities {
		before[c.ID] = c
	}
	changed := false
	for _, c := range next {
		if b, ok := before[c.ID]; !ok || b.State != c.State || b.Version != c.Version {
			changed = true
		}
	}
	s.capabilities = next
	s.checkedAt = &at
	s.mu.Unlock()
	if changed && s.Log != nil {
		var found []string
		for _, c := range next {
			if c.State == "available" {
				found = append(found, c.ID)
			}
		}
		sort.Strings(found)
		list := strings.Join(found, ", ")
		if list == "" {
			list = "none"
		}
		s.Log("Checked tools in " + time.Since(started).Round(time.Millisecond).String() + "; available: " + list)
	}
}

func (s *Service) probe(ctx context.Context, sp spec, run runFn) []Capability {
	file, source := "", "system"
	if sp.managed != "" {
		if managed := filepath.Join(s.DataDir, "tools", sp.managed); isFile(managed) {
			file, source = managed, "managed"
		}
	}
	if file == "" {
		for _, name := range sp.binaries {
			if f := tools.Find(name); f != "" {
				file = f
				break
			}
		}
	}
	if file == "" {
		return []Capability{{ID: sp.id, Label: sp.label, State: "missing", Detail: sp.label + " isn't installed", Fixes: sp.fixes}}
	}
	result, err := run(ctx, file, sp.version, 10*time.Second)
	output := result.Stdout + "\n" + result.Stderr
	var tool Capability
	switch {
	case err != nil:
		tool = Capability{ID: sp.id, Label: sp.label, Source: source, Path: file, State: "error", Detail: err.Error(), Fixes: sp.fixes}
	case result.ExitCode == 0 && ParseVersion(output) != "":
		tool = Capability{ID: sp.id, Label: sp.label, Source: source, Path: file, State: "available", Version: ParseVersion(output), Fixes: []Fix{}}
	case runtime.GOOS == "windows" && strings.Contains(strings.ToLower(file), "windowsapps"):
		// Windows ships a `python.exe` that only opens the Microsoft Store.
		return []Capability{{ID: sp.id, Label: sp.label, State: "missing", Detail: "Only the Microsoft Store shortcut is installed", Fixes: sp.fixes}}
	default:
		detail := firstLine(output)
		if detail == "" {
			detail = "Exited with code " + itoa(result.ExitCode)
		}
		tool = Capability{ID: sp.id, Label: sp.label, Source: source, Path: file, State: "error", Detail: detail, Fixes: sp.fixes}
	}
	if tool.State != "available" || sp.deep == nil {
		return []Capability{tool}
	}
	return append([]Capability{tool}, sp.deep(ctx, file, run)...)
}

func itoa(n int) string { return strconv.Itoa(n) }

func isFile(file string) bool {
	st, err := os.Stat(file)
	return err == nil && st.Mode().IsRegular()
}

// DriverProblem says why apps can't run with a driver on this computer, from the toolchain map
// ("" when they can).
func DriverProblem(id string, t Toolchain) string {
	if id == "native" {
		return ""
	}
	if id == "kubernetes" {
		return "Running apps on Kubernetes isn't supported yet"
	}
	find := func(capability string) *Capability {
		for i := range t.Capabilities {
			if t.Capabilities[i].ID == capability {
				return &t.Capabilities[i]
			}
		}
		return nil
	}
	usable := func(capability string) bool {
		c := find(capability)
		return c != nil && (c.State == "available" || c.State == "degraded")
	}
	if !usable("docker") {
		return "Docker isn't installed on this computer. Install Docker, or run this app natively."
	}
	if c := find("docker.engine"); c != nil && c.State == "error" {
		if c.Detail != "" {
			return c.Detail
		}
		return "Docker can't be used on this computer right now."
	}
	if !usable("docker.engine") {
		return "Docker isn't running. Start Docker, then deploy again."
	}
	return ""
}

// CurrentDriverProblem checks the map again before saying no: Docker may have been started since.
func (s *Service) CurrentDriverProblem(ctx context.Context, id string) string {
	if DriverProblem(id, s.Get(ctx)) == "" {
		return ""
	}
	return DriverProblem(id, s.Refresh(ctx))
}
