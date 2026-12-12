package projects

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode"

	"golang.org/x/text/unicode/norm"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/detect"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

// Error is a failure fit for the caller, with an oRPC error code.
type Error struct {
	Code    string
	Message string
	Data    map[string]any
}

func (e *Error) Error() string { return e.Message }

func notFound(what string) error { return &Error{Code: "NOT_FOUND", Message: what + " not found"} }

// Caller is who is calling, with their effective permissions.
type Caller struct {
	WorkspaceID, UserID, DeviceID string
	Permissions                   uint64
}

var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

// Slugify makes a URL-safe name: "My Blog!" → "my-blog".
func Slugify(name string) string {
	var b strings.Builder
	for _, r := range norm.NFKD.String(name) {
		if !unicode.Is(unicode.Mn, r) || r < 0x300 || r > 0x36f {
			b.WriteRune(r)
		}
	}
	slug := strings.Trim(nonSlug.ReplaceAllString(strings.ToLower(b.String()), "-"), "-")
	if len(slug) > 50 {
		slug = slug[:50]
	}
	if slug == "" {
		return "app"
	}
	return slug
}

// commandsOf is the part of a plan that is code: changing it needs SERVICE_EDIT_COMMANDS.
func commandsOf(p *contract.Plan) string {
	raw, _ := json.Marshal([]any{p.Install, p.Build, p.Start, p.Workdir, p.StaticOutput})
	return string(raw)
}

func kindOf(p contract.Plan) string {
	switch {
	case len(p.Image) > 0:
		return "database"
	case p.StaticOutput != nil:
		return "static"
	case len(p.Ports) > 0:
		return "web"
	default:
		return "worker"
	}
}

// Service is the projects API.
type Service struct {
	// DatabasesDir holds databases' (empty) project folders (ADR-0053).
	DatabasesDir string
	DB           *db.DB
	Runner       *Runner
	Secrets      *secretbox.Box
	Ports        PortRange
	Events       *events.Bus
	// Removed is told which services a deleted project took with it (their stats history goes).
	Removed func(ctx context.Context, serviceIDs []string)
}

// Check fails with NOT_FOUND unless the service exists in the caller's workspace.
func (s *Service) Check(ctx context.Context, c Caller, id string) error {
	_, err := s.service(ctx, c, id)
	return err
}

// ToDeployment is a deployment as the API returns it.
func ToDeployment(d db.DeploymentRow) *contract.Deployment { return toDeployment(d) }

func toDeployment(d db.DeploymentRow) *contract.Deployment {
	out := &contract.Deployment{ID: d.ID, ServiceID: d.ServiceID, Number: d.Number, Trigger: d.Trigger,
		Revision: d.Revision, State: d.State, CreatedAt: d.CreatedAt}
	if d.Error.Valid {
		out.Error = &d.Error.String
	}
	if d.StartedAt.Valid {
		out.StartedAt = &d.StartedAt.Int64
	}
	if d.FinishedAt.Valid {
		out.FinishedAt = &d.FinishedAt.Int64
	}
	return out
}

func str(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	return &n.String
}

func (s *Service) toService(ctx context.Context, r db.ServiceRow, statuses map[string]string) (contract.Service, error) {
	latest, err := db.ListDeployments(ctx, s.DB, r.WorkspaceID, r.ID, 1)
	if err != nil {
		return contract.Service{}, err
	}
	out := contract.Service{ID: r.ID, ProjectID: r.ProjectID, Name: r.Name, Kind: r.Kind, Driver: r.Driver,
		Source: r.Source, Plan: r.Plan, RestartPolicy: r.RestartPolicy, AutoStart: r.AutoStart, Status: "unknown"}
	if r.Limits != nil {
		out.Limits = *r.Limits
	}
	if r.Port.Valid {
		p := int(r.Port.Int64)
		out.Port = &p
		if r.Plan != nil && servesPort(*r.Plan) {
			url := fmt.Sprintf("http://127.0.0.1:%d", p)
			out.URL = &url
		}
	}
	if statuses != nil {
		out.Status = "stopped"
		if st, ok := statuses[r.ID]; ok {
			out.Status = st
		}
	}
	if len(latest) == 1 {
		out.LatestDeployment = toDeployment(latest[0])
	}
	return out, nil
}

func toProject(p db.ProjectRow, services []contract.Service) contract.Project {
	if services == nil {
		services = []contract.Service{}
	}
	return contract.Project{ID: p.ID, Name: p.Name, Slug: p.Slug, Description: str(p.Description), Color: str(p.Color),
		Icon: str(p.Icon), CategoryID: str(p.CategoryID), CreatedAt: p.CreatedAt, UpdatedAt: p.UpdatedAt, Services: services}
}

// statuses is nil when the supervisor isn't running and nothing was deployed by this engine.
func (s *Service) statuses() map[string]string { return s.Runner.Statuses() }

func (s *Service) List(ctx context.Context, c Caller) ([]contract.Project, error) {
	projects, err := db.ListProjects(ctx, s.DB, c.WorkspaceID)
	if err != nil {
		return nil, err
	}
	services, err := db.ListServices(ctx, s.DB, c.WorkspaceID, "")
	if err != nil {
		return nil, err
	}
	statuses := s.statuses()
	out := []contract.Project{}
	for _, p := range projects {
		var list []contract.Service
		for _, r := range services {
			if r.ProjectID == p.ID {
				svc, err := s.toService(ctx, r, statuses)
				if err != nil {
					return nil, err
				}
				list = append(list, svc)
			}
		}
		out = append(out, toProject(p, list))
	}
	return out, nil
}

func (s *Service) Get(ctx context.Context, c Caller, id string) (contract.Project, error) {
	p, err := db.GetProject(ctx, s.DB, c.WorkspaceID, id)
	if err != nil {
		return contract.Project{}, err
	}
	if p == nil {
		return contract.Project{}, notFound("Project")
	}
	rows, err := db.ListServices(ctx, s.DB, c.WorkspaceID, id)
	if err != nil {
		return contract.Project{}, err
	}
	statuses := s.statuses()
	var list []contract.Service
	for _, r := range rows {
		svc, err := s.toService(ctx, r, statuses)
		if err != nil {
			return contract.Project{}, err
		}
		list = append(list, svc)
	}
	return toProject(*p, list), nil
}

func badFolder(err error) error {
	var fe *detect.FolderError
	if errors.As(err, &fe) {
		return &Error{Code: "BAD_REQUEST", Message: fe.Error()}
	}
	return err
}

func (s *Service) Detect(folder string) (contract.DetectionResult, error) {
	result, err := detect.Folder(folder)
	return result, badFolder(err)
}

// CreateInput is projects.create's input.
type CreateInput struct {
	Name   string              `json:"name"`
	Path   string              `json:"path"`
	Plan   *contract.Plan      `json:"plan"`
	Env    []contract.EnvInput `json:"env"`
	Deploy *bool               `json:"deploy"`
}

// Create makes a project with one service from a folder. Commands that differ from what
// detection proposes need SERVICE_EDIT_COMMANDS as well (commands are code).
func (s *Service) Create(ctx context.Context, c Caller, in CreateInput) (contract.Project, error) {
	folder, err := detect.CheckFolder(in.Path)
	if err != nil {
		return contract.Project{}, badFolder(err)
	}
	detected, err := detect.Folder(folder)
	if err != nil {
		return contract.Project{}, badFolder(err)
	}
	custom := detected.Plan == nil || commandsOf(detected.Plan) != commandsOf(in.Plan)
	if custom && c.Permissions&contract.ServiceEditCommands == 0 {
		return contract.Project{}, &Error{Code: "FORBIDDEN",
			Message: "Changing how an app is installed, built or started needs the “Edit commands” permission",
			Data:    map[string]any{"reason": "SERVICE_EDIT_COMMANDS"}}
	}
	deploy := in.Deploy == nil || *in.Deploy
	project, err := s.insert(ctx, c, insertInput{Name: in.Name, Folder: folder, Plan: *in.Plan, Env: in.Env,
		Driver: "native", Deploy: deploy, Audit: map[string]any{"name": in.Name, "path": folder, "custom": custom}})
	if err != nil {
		return contract.Project{}, err
	}
	return s.Get(ctx, c, project)
}

type insertInput struct {
	Name, Folder string
	Plan         contract.Plan
	Env          []contract.EnvInput
	Driver       string
	Deploy       bool
	Audit        map[string]any
}

// insert adds an app's project and service (and settings), then deploys it if asked; the
// project's id.
func (s *Service) insert(ctx context.Context, c Caller, in insertInput) (string, error) {
	plan, folder := in.Plan, in.Folder
	at := nowMs()
	var port sql.NullInt64
	if servesPort(plan) {
		taken, err := db.AllocatedPorts(ctx, s.DB)
		if err != nil {
			return "", err
		}
		p, err := AllocatePort(taken, s.Ports)
		if err != nil {
			return "", err
		}
		port = sql.NullInt64{Int64: int64(p), Valid: true}
	}
	project := db.ProjectRow{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, Name: in.Name, CreatedAt: at, UpdatedAt: at}
	service := db.ServiceRow{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ProjectID: project.ID, Name: "app",
		Kind: kindOf(plan), Driver: in.Driver, Source: contract.Source{Type: "localPath", Path: folder}, Plan: &plan,
		RestartPolicy: "on-failure", AutoStart: true, Port: port, CreatedAt: at, UpdatedAt: at}
	envRows, err := s.envRows(c, service.ID, in.Env)
	if err != nil {
		return "", err
	}
	err = s.DB.Tx(ctx, func(tx *sql.Tx) error {
		base := Slugify(in.Name)
		slug := base
		for n := 2; ; n++ {
			exists, err := db.SlugExists(ctx, tx, c.WorkspaceID, slug)
			if err != nil {
				return err
			}
			if !exists {
				break
			}
			slug = fmt.Sprintf("%s-%d", base, n)
		}
		project.Slug = slug
		if err := db.InsertProject(ctx, tx, project); err != nil {
			return err
		}
		if err := db.InsertService(ctx, tx, service); err != nil {
			return err
		}
		if err := db.ReplaceEnv(ctx, tx, c.WorkspaceID, service.ID, envRows); err != nil {
			return err
		}
		return db.AppendAudit(ctx, tx, db.Audit{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ActorUserID: c.UserID,
			ActorDevID: c.DeviceID, Action: "project.created", Target: project.ID,
			Metadata: in.Audit, At: nowMs()})
	})
	if err != nil {
		return "", err
	}
	s.changed(c, "project.changed", "projectId", project.ID, "created")
	if in.Deploy {
		if _, err := s.Runner.Deploy(&service, "manual", c.UserID); err != nil {
			return "", err
		}
	}
	return project.ID, nil
}

func (s *Service) envRows(c Caller, serviceID string, vars []contract.EnvInput) ([]db.EnvRow, error) {
	at := nowMs()
	out := make([]db.EnvRow, 0, len(vars))
	for _, v := range vars {
		if v.Value == nil {
			// No stored value to keep for a new service.
			return nil, &Error{Code: "BAD_REQUEST", Message: "Enter a value for " + v.Key}
		}
		value := *v.Value
		if v.Secret {
			value = s.Secrets.Encrypt(value)
		}
		out = append(out, db.EnvRow{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ServiceID: serviceID,
			Key: v.Key, Value: value, Secret: v.Secret, UpdatedAt: at})
	}
	return out, nil
}

func (s *Service) service(ctx context.Context, c Caller, id string) (*db.ServiceRow, error) {
	row, err := db.GetService(ctx, s.DB, c.WorkspaceID, id)
	if err != nil {
		return nil, err
	}
	if row == nil {
		return nil, notFound("Service")
	}
	return row, nil
}

// Deploy builds and starts the service from its current plan.
func (s *Service) Deploy(ctx context.Context, c Caller, id string) (*contract.Deployment, error) {
	row, err := s.service(ctx, c, id)
	if err != nil {
		return nil, err
	}
	if row.Plan == nil {
		return nil, &Error{Code: "BAD_REQUEST", Message: "This app has no plan to deploy yet"}
	}
	d, err := s.Runner.Deploy(row, "manual", c.UserID)
	if err != nil {
		return nil, err
	}
	return toDeployment(*d), nil
}

func (s *Service) Stop(ctx context.Context, c Caller, id string) (contract.Service, error) {
	row, err := s.service(ctx, c, id)
	if err != nil {
		return contract.Service{}, err
	}
	if err := s.Runner.Stop(row); err != nil {
		return contract.Service{}, err
	}
	_ = db.AppendAudit(ctx, s.DB, db.Audit{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ActorUserID: c.UserID,
		ActorDevID: c.DeviceID, Action: "service.stopped", Target: row.ID, At: nowMs()})
	return s.toService(ctx, *row, s.statuses())
}

func (s *Service) Deployments(ctx context.Context, c Caller, id string, limit int) ([]*contract.Deployment, error) {
	if _, err := s.service(ctx, c, id); err != nil {
		return nil, err
	}
	rows, err := db.ListDeployments(ctx, s.DB, c.WorkspaceID, id, limit)
	if err != nil {
		return nil, err
	}
	out := []*contract.Deployment{}
	for _, r := range rows {
		out = append(out, toDeployment(r))
	}
	return out, nil
}
