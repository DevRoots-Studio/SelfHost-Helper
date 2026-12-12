// Package contract mirrors the shapes of @selfhost/contracts that this engine serves: the same
// JSON on the wire, so the desktop app and the command line can't tell the engines apart.
// Optional fields are pointers with omitempty (absent, never null); lists are never null.
package contract

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"
)

// Step is one command, always an argument array, never a shell string (06-security).
type Step struct {
	Command string   `json:"command"`
	Args    []string `json:"args"`
	Cwd     *string  `json:"cwd,omitempty"`
	Shell   *bool    `json:"shell,omitempty"`
}

type PlanRuntime struct {
	Name     string `json:"name"`
	Version  string `json:"version"`
	Source   string `json:"source"`
	Flexible *bool  `json:"flexible,omitempty"`
}

type PlanPort struct {
	Name     string `json:"name"`
	Target   *int   `json:"target,omitempty"`
	Protocol string `json:"protocol"`
}

type PlanEnvVar struct {
	Key         string  `json:"key"`
	Required    bool    `json:"required"`
	Default     *string `json:"default,omitempty"`
	Secret      bool    `json:"secret"`
	Description *string `json:"description,omitempty"`
}

// Plan is the driver-agnostic build/run plan (02-domain-model). Parts this engine doesn't use
// yet (health checks, images) are carried through unchanged.
type Plan struct {
	Detector            string          `json:"detector"`
	Confidence          float64         `json:"confidence"`
	Runtime             *PlanRuntime    `json:"runtime,omitempty"`
	PackageManager      *string         `json:"packageManager,omitempty"`
	Install             []Step          `json:"install"`
	Build               []Step          `json:"build"`
	Start               *Step           `json:"start,omitempty"`
	Workdir             string          `json:"workdir"`
	Ports               []PlanPort      `json:"ports"`
	Env                 []PlanEnvVar    `json:"env"`
	HealthCheck         json.RawMessage `json:"healthCheck,omitempty"`
	StaticOutput        *string         `json:"staticOutput,omitempty"`
	Notes               []string        `json:"notes"`
	StartTimeoutSeconds *int            `json:"startTimeoutSeconds,omitempty"`
	Image               json.RawMessage `json:"image,omitempty"`
}

var envKey = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
var outsideRoot = regexp.MustCompile(`^([A-Za-z]:|[\\/])`)

func relativeInside(p string) bool {
	if outsideRoot.MatchString(p) {
		return false
	}
	for _, part := range regexp.MustCompile(`[\\/]`).Split(p, -1) {
		if part == ".." {
			return false
		}
	}
	return true
}

// Normalize fills empty lists, as the schema's parse leaves them.
func (p *Plan) Normalize() {
	if p.Install == nil {
		p.Install = []Step{}
	}
	if p.Build == nil {
		p.Build = []Step{}
	}
	if p.Ports == nil {
		p.Ports = []PlanPort{}
	}
	if p.Env == nil {
		p.Env = []PlanEnvVar{}
	}
	if p.Notes == nil {
		p.Notes = []string{}
	}
	for i := range p.Install {
		if p.Install[i].Args == nil {
			p.Install[i].Args = []string{}
		}
	}
	for i := range p.Build {
		if p.Build[i].Args == nil {
			p.Build[i].Args = []string{}
		}
	}
	if p.Start != nil && p.Start.Args == nil {
		p.Start.Args = []string{}
	}
}

// Validate checks what PlanSchema checks that matters for running it.
func (p *Plan) Validate() error {
	p.Normalize()
	if p.Detector == "" || len(p.Detector) > 40 {
		return fmt.Errorf("plan.detector is required")
	}
	if p.Confidence < 0 || p.Confidence > 1 {
		return fmt.Errorf("plan.confidence must be between 0 and 1")
	}
	if len(p.Install) > 20 || len(p.Build) > 20 || len(p.Ports) > 10 || len(p.Env) > 200 || len(p.Notes) > 50 {
		return fmt.Errorf("plan has too many entries")
	}
	steps := append(append([]Step{}, p.Install...), p.Build...)
	if p.Start != nil {
		steps = append(steps, *p.Start)
	}
	for _, s := range steps {
		if s.Command == "" || len(s.Command) > 500 || len(s.Args) > 200 {
			return fmt.Errorf("plan has an invalid command")
		}
	}
	if !relativeInside(p.Workdir) {
		return fmt.Errorf("plan.workdir must be a folder inside the project")
	}
	if p.StaticOutput != nil && !relativeInside(*p.StaticOutput) {
		return fmt.Errorf("plan.staticOutput must be a folder inside the project")
	}
	for _, v := range p.Env {
		if !envKey.MatchString(v.Key) {
			return fmt.Errorf("plan.env has an invalid key %q", v.Key)
		}
	}
	for _, port := range p.Ports {
		if port.Protocol != "http" && port.Protocol != "tcp" {
			return fmt.Errorf("plan.ports has an invalid protocol")
		}
	}
	if p.StartTimeoutSeconds != nil && (*p.StartTimeoutSeconds < 10 || *p.StartTimeoutSeconds > 1800) {
		return fmt.Errorf("plan.startTimeoutSeconds must be between 10 and 1800")
	}
	return nil
}

// ValidEnvKey reports whether a setting's name is allowed.
func ValidEnvKey(key string) bool { return len(key) <= 200 && envKey.MatchString(key) }

// Source is where a service's code comes from.
type Source struct {
	Type string `json:"type"`
	Path string `json:"path"`
}

type CommitRef struct {
	Commit  string `json:"commit"`
	Subject string `json:"subject"`
}

type Deployment struct {
	ID         string     `json:"id"`
	ServiceID  string     `json:"serviceId"`
	Number     int        `json:"number"`
	Trigger    string     `json:"trigger"`
	Revision   *CommitRef `json:"revision"`
	State      string     `json:"state"`
	Error      *string    `json:"error"`
	CreatedAt  int64      `json:"createdAt"`
	StartedAt  *int64     `json:"startedAt"`
	FinishedAt *int64     `json:"finishedAt"`
}

type Limits struct {
	Cpus     *float64 `json:"cpus"`
	MemoryMb *int     `json:"memoryMb"`
}

type Service struct {
	ID               string      `json:"id"`
	ProjectID        string      `json:"projectId"`
	Name             string      `json:"name"`
	Kind             string      `json:"kind"`
	Driver           string      `json:"driver"`
	Source           Source      `json:"source"`
	Plan             *Plan       `json:"plan"`
	RestartPolicy    string      `json:"restartPolicy"`
	AutoStart        bool        `json:"autoStart"`
	Limits           Limits      `json:"limits"`
	Port             *int        `json:"port"`
	URL              *string     `json:"url"`
	Status           string      `json:"status"`
	LatestDeployment *Deployment `json:"latestDeployment"`
}

type Project struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Slug        string    `json:"slug"`
	Description *string   `json:"description"`
	Color       *string   `json:"color"`
	Icon        *string   `json:"icon"`
	CategoryID  *string   `json:"categoryId"`
	CreatedAt   int64     `json:"createdAt"`
	UpdatedAt   int64     `json:"updatedAt"`
	Services    []Service `json:"services"`
}

type Alternative struct {
	Detector   string  `json:"detector"`
	Confidence float64 `json:"confidence"`
}

type DetectionResult struct {
	SuggestedName string        `json:"suggestedName"`
	Plan          *Plan         `json:"plan"`
	Explanation   []string      `json:"explanation"`
	Warnings      []string      `json:"warnings"`
	Alternatives  []Alternative `json:"alternatives"`
}

type LogLine struct {
	Ts           int64  `json:"ts"`
	Stream       string `json:"stream"`
	Text         string `json:"text"`
	DeploymentID string `json:"deploymentId,omitempty"`
}

type EnvVar struct {
	Key    string  `json:"key"`
	Value  *string `json:"value"`
	Secret bool    `json:"secret"`
}

// EnvInput is a setting as sent by a client; a secret sent as null keeps its stored value.
type EnvInput struct {
	Key    string  `json:"key"`
	Value  *string `json:"value"`
	Secret bool    `json:"secret"`
}

type Session struct {
	WorkspaceID           string `json:"workspaceId"`
	UserID                string `json:"userId"`
	DeviceID              string `json:"deviceId"`
	AccessToken           string `json:"accessToken"`
	AccessTokenExpiresAt  int64  `json:"accessTokenExpiresAt"`
	RefreshToken          string `json:"refreshToken"`
	RefreshTokenExpiresAt int64  `json:"refreshTokenExpiresAt"`
}

type WhoAmI struct {
	WorkspaceID   string `json:"workspaceId"`
	UserID        string `json:"userId"`
	DeviceID      string `json:"deviceId"`
	DisplayName   string `json:"displayName"`
	WorkspaceName string `json:"workspaceName"`
	IsOwner       bool   `json:"isOwner"`
	Permissions   string `json:"permissions"`
}

// Trim mirrors zod's .trim().
func Trim(s string) string { return strings.TrimSpace(s) }

// Category is a sidebar group.
type Category struct {
	ID        string  `json:"id"`
	Name      string  `json:"name"`
	Color     *string `json:"color"`
	SortOrder int     `json:"sortOrder"`
	CreatedAt int64   `json:"createdAt"`
}
