package domains

import (
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

// Domain is a domain an app answers on.
type Domain struct {
	ID        string  `json:"id"`
	ServiceID string  `json:"serviceId"`
	Hostname  string  `json:"hostname"`
	State     string  `json:"state"` // waiting | secure | error | off
	Message   *string `json:"message"`
}

// CaddyState is Caddy as the settings page shows it.
type CaddyState struct {
	State   string  `json:"state"`
	Error   *string `json:"error"`
	Version string  `json:"version"`
}

// State is the domains settings page.
type State struct {
	Settings Settings   `json:"settings"`
	Caddy    CaddyState `json:"caddy"`
}

// Service is apps' domains, served by Caddy with automatic HTTPS.
type Service struct {
	DB      *db.DB
	Caddy   *Caddy
	DataDir string
	Now     func() time.Time
}

type row struct{ id, workspaceID, serviceID, hostname string }

func fail(code, msg string) error { return &projects.Error{Code: code, Message: msg} }

func (s *Service) rows(ctx context.Context, where string, args ...any) ([]row, error) {
	rs, err := s.DB.QueryContext(ctx, `SELECT id, workspace_id, service_id, hostname FROM domains WHERE `+where+` ORDER BY hostname`, args...)
	if err != nil {
		return nil, err
	}
	defer rs.Close()
	var out []row
	for rs.Next() {
		var r row
		if err := rs.Scan(&r.id, &r.workspaceID, &r.serviceID, &r.hostname); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rs.Err()
}

func (s *Service) service(ctx context.Context, c projects.Caller, id string) (*db.ServiceRow, error) {
	svc, err := db.GetService(ctx, s.DB, c.WorkspaceID, id)
	if err == nil && svc == nil {
		err = fail("NOT_FOUND", "App not found")
	}
	return svc, err
}

func (s *Service) view(r row) Domain {
	state, caddyErr := s.Caddy.State()
	st, msg := Status(r.hostname, state, caddyErr, s.Caddy.Log())
	return Domain{ID: r.id, ServiceID: r.serviceID, Hostname: r.hostname, State: st, Message: msg}
}

// List is an app's domains.
func (s *Service) List(ctx context.Context, c projects.Caller, serviceID string) ([]Domain, error) {
	if _, err := s.service(ctx, c, serviceID); err != nil {
		return nil, err
	}
	rows, err := s.rows(ctx, `workspace_id = ? AND service_id = ?`, c.WorkspaceID, serviceID)
	if err != nil {
		return nil, err
	}
	out := []Domain{}
	for _, r := range rows {
		out = append(out, s.view(r))
	}
	return out, nil
}

// Add serves the app at a domain; the domain's DNS must point at this computer.
func (s *Service) Add(ctx context.Context, c projects.Caller, serviceID, input string) (Domain, error) {
	svc, err := s.service(ctx, c, serviceID)
	if err != nil {
		return Domain{}, err
	}
	hostname := NormalizeHostname(input)
	if hostname == "" {
		return Domain{}, fail("BAD_REQUEST", "That isn't a domain name. Use one like app.example.com.")
	}
	if !svc.Port.Valid {
		return Domain{}, fail("PRECONDITION_FAILED", "This app doesn't answer on a port, so there's nothing for a domain to show.")
	}
	taken, err := s.rows(ctx, `hostname = ?`, hostname)
	if err != nil {
		return Domain{}, err
	}
	if len(taken) > 0 {
		if taken[0].serviceID == serviceID {
			return Domain{}, fail("CONFLICT", "This app already has that domain.")
		}
		return Domain{}, fail("CONFLICT", "Another app already uses that domain.")
	}
	now := time.Now
	if s.Now != nil {
		now = s.Now
	}
	r := row{id: ids.UUIDv7(), workspaceID: c.WorkspaceID, serviceID: serviceID, hostname: hostname}
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO domains (id, workspace_id, service_id, hostname, created_at) VALUES (?, ?, ?, ?, ?)`,
		r.id, r.workspaceID, r.serviceID, r.hostname, now().UnixMilli()); err != nil {
		return Domain{}, err
	}
	if err := s.Apply(ctx); err != nil {
		return Domain{}, err
	}
	return s.view(r), nil
}

// Remove stops serving the app at a domain.
func (s *Service) Remove(ctx context.Context, c projects.Caller, serviceID, domainID string) (map[string]string, error) {
	if _, err := s.service(ctx, c, serviceID); err != nil {
		return nil, err
	}
	rows, err := s.rows(ctx, `workspace_id = ? AND id = ?`, c.WorkspaceID, domainID)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 || rows[0].serviceID != serviceID {
		return nil, fail("NOT_FOUND", "Domain not found")
	}
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM domains WHERE workspace_id = ? AND id = ?`, c.WorkspaceID, domainID); err != nil {
		return nil, err
	}
	return map[string]string{"id": domainID}, s.Apply(ctx)
}

func (s *Service) settings(ctx context.Context) (Settings, error) {
	_, all, err := db.WorkspaceSettings(ctx, s.DB)
	if err != nil {
		return Settings{}, err
	}
	raw, ok := all["domains"]
	if !ok {
		return DefaultSettings, nil
	}
	var probe map[string]json.RawMessage
	var out Settings
	if json.Unmarshal(raw, &probe) != nil || probe["httpPort"] == nil || probe["httpsPort"] == nil || probe["email"] == nil ||
		json.Unmarshal(raw, &out) != nil || !out.Valid() {
		return DefaultSettings, nil
	}
	return out, nil
}

// State is the settings page: where Caddy listens, and how it's doing.
func (s *Service) State(ctx context.Context) (State, error) {
	settings, err := s.settings(ctx)
	if err != nil {
		return State{}, err
	}
	state, caddyErr := s.Caddy.State()
	return State{Settings: settings, Caddy: CaddyState{State: state, Error: caddyErr, Version: Version}}, nil
}

// SetSettings changes where Caddy listens, and the email for the certificate authority.
func (s *Service) SetSettings(ctx context.Context, settings Settings) (State, error) {
	if err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		id, all, err := db.WorkspaceSettings(ctx, tx)
		if err != nil || id == "" {
			return err
		}
		if all == nil {
			all = map[string]json.RawMessage{}
		}
		all["domains"], _ = json.Marshal(settings)
		return db.SetWorkspaceSettings(ctx, tx, id, all)
	}); err != nil {
		return State{}, err
	}
	if err := s.Apply(ctx); err != nil {
		return State{}, err
	}
	return s.State(ctx)
}

// Apply rebuilds Caddy's configuration from every domain, and stops it when there are none.
func (s *Service) Apply(ctx context.Context) error {
	ws, err := db.GetWorkspace(ctx, s.DB)
	if err != nil || ws == nil {
		return err
	}
	rows, err := s.rows(ctx, `workspace_id = ?`, ws.ID)
	if err != nil {
		return err
	}
	services, err := db.ListServices(ctx, s.DB, ws.ID, "")
	if err != nil {
		return err
	}
	ports := map[string]int{}
	for _, svc := range services {
		if svc.Port.Valid {
			ports[svc.ID] = int(svc.Port.Int64)
		}
	}
	var routes []Route
	for _, r := range rows {
		if port := ports[r.serviceID]; port != 0 {
			routes = append(routes, Route{r.hostname, port})
		}
	}
	if len(routes) == 0 {
		s.Caddy.Apply(ctx, nil)
		return nil
	}
	settings, err := s.settings(ctx)
	if err != nil {
		return err
	}
	s.Caddy.Apply(ctx, Config(routes, settings, filepath.Join(s.DataDir, "caddy", "data")))
	return nil
}

// Forget drops removed apps' domains.
func (s *Service) Forget(ctx context.Context, serviceIDs []string) error {
	for _, id := range serviceIDs {
		if _, err := s.DB.ExecContext(ctx, `DELETE FROM domains WHERE service_id = ?`, id); err != nil {
			return err
		}
	}
	return s.Apply(ctx)
}
