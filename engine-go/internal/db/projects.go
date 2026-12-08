package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// ProjectRow is a row of `projects`.
type ProjectRow struct {
	ID, WorkspaceID, Name, Slug          string
	Description, Color, Icon, CategoryID sql.NullString
	SortOrder                            int
	CreatedAt, UpdatedAt                 int64
}

const projectCols = `id, workspace_id, name, slug, description, color, icon, category_id, sort_order, created_at, updated_at`

func scanProject(s interface{ Scan(...any) error }) (*ProjectRow, error) {
	var p ProjectRow
	err := s.Scan(&p.ID, &p.WorkspaceID, &p.Name, &p.Slug, &p.Description, &p.Color, &p.Icon, &p.CategoryID, &p.SortOrder, &p.CreatedAt, &p.UpdatedAt)
	return &p, err
}

func ListProjects(ctx context.Context, q Querier, workspaceID string) ([]ProjectRow, error) {
	rows, err := q.QueryContext(ctx, `SELECT `+projectCols+` FROM projects WHERE workspace_id = ? ORDER BY sort_order, created_at`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ProjectRow
	for rows.Next() {
		p, err := scanProject(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

func GetProject(ctx context.Context, q Querier, workspaceID, id string) (*ProjectRow, error) {
	p, err := scanProject(q.QueryRowContext(ctx, `SELECT `+projectCols+` FROM projects WHERE workspace_id = ? AND id = ?`, workspaceID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return p, err
}

func SlugExists(ctx context.Context, q Querier, workspaceID, slug string) (bool, error) {
	var n int
	err := q.QueryRowContext(ctx, `SELECT count(*) FROM projects WHERE workspace_id = ? AND slug = ?`, workspaceID, slug).Scan(&n)
	return n > 0, err
}

func InsertProject(ctx context.Context, q Querier, p ProjectRow) error {
	_, err := q.ExecContext(ctx, `INSERT INTO projects (`+projectCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		p.ID, p.WorkspaceID, p.Name, p.Slug, p.Description, p.Color, p.Icon, p.CategoryID, p.SortOrder, p.CreatedAt, p.UpdatedAt)
	return err
}

// ServiceRow is a row of `services`, with its JSON columns decoded.
type ServiceRow struct {
	ID, WorkspaceID, ProjectID, Name, Kind, Driver string
	Source                                         contract.Source
	Plan                                           *contract.Plan
	RestartPolicy                                  string
	AutoStart                                      bool
	Limits                                         *contract.Limits
	Port                                           sql.NullInt64
	CreatedAt, UpdatedAt                           int64
}

const serviceCols = `id, workspace_id, project_id, name, kind, driver, source, plan, restart_policy, auto_start, limits, port, created_at, updated_at`

func scanService(s interface{ Scan(...any) error }) (*ServiceRow, error) {
	var r ServiceRow
	var source string
	var plan, limits sql.NullString
	err := s.Scan(&r.ID, &r.WorkspaceID, &r.ProjectID, &r.Name, &r.Kind, &r.Driver, &source, &plan, &r.RestartPolicy, &r.AutoStart, &limits, &r.Port, &r.CreatedAt, &r.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(source), &r.Source); err != nil {
		return nil, err
	}
	if plan.Valid && plan.String != "null" {
		r.Plan = &contract.Plan{}
		if err := json.Unmarshal([]byte(plan.String), r.Plan); err != nil {
			return nil, err
		}
		r.Plan.Normalize()
	}
	if limits.Valid && limits.String != "null" {
		r.Limits = &contract.Limits{}
		_ = json.Unmarshal([]byte(limits.String), r.Limits)
	}
	return &r, nil
}

func ListServices(ctx context.Context, q Querier, workspaceID, projectID string) ([]ServiceRow, error) {
	query := `SELECT ` + serviceCols + ` FROM services WHERE workspace_id = ?`
	args := []any{workspaceID}
	if projectID != "" {
		query += ` AND project_id = ?`
		args = append(args, projectID)
	}
	rows, err := q.QueryContext(ctx, query+` ORDER BY created_at`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ServiceRow
	for rows.Next() {
		s, err := scanService(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *s)
	}
	return out, rows.Err()
}

func GetService(ctx context.Context, q Querier, workspaceID, id string) (*ServiceRow, error) {
	s, err := scanService(q.QueryRowContext(ctx, `SELECT `+serviceCols+` FROM services WHERE workspace_id = ? AND id = ?`, workspaceID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return s, err
}

func InsertService(ctx context.Context, q Querier, s ServiceRow) error {
	source, _ := json.Marshal(s.Source)
	var plan, limits any
	if s.Plan != nil {
		raw, _ := json.Marshal(s.Plan)
		plan = string(raw)
	}
	if s.Limits != nil {
		raw, _ := json.Marshal(s.Limits)
		limits = string(raw)
	}
	_, err := q.ExecContext(ctx, `INSERT INTO services (`+serviceCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		s.ID, s.WorkspaceID, s.ProjectID, s.Name, s.Kind, s.Driver, string(source), plan, s.RestartPolicy, s.AutoStart, limits, s.Port, s.CreatedAt, s.UpdatedAt)
	return err
}

// AllocatedPorts lists every port a service owns, in every workspace.
// ServiceDrivers is what each service runs with ("native", "docker"), by service id.
func ServiceDrivers(ctx context.Context, q Querier) (map[string]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, driver FROM services`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var id, driver string
		if err := rows.Scan(&id, &driver); err != nil {
			return nil, err
		}
		out[id] = driver
	}
	return out, rows.Err()
}

func AllocatedPorts(ctx context.Context, q Querier) (map[int]bool, error) {
	rows, err := q.QueryContext(ctx, `SELECT port FROM services WHERE port IS NOT NULL`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]bool{}
	for rows.Next() {
		var p int
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out[p] = true
	}
	return out, rows.Err()
}

// EnvRow is a stored setting; a secret's value is sealed by the secret box.
type EnvRow struct {
	ID, WorkspaceID, ServiceID, Key, Value string
	Secret                                 bool
	UpdatedAt                              int64
}

func ListEnv(ctx context.Context, q Querier, workspaceID, serviceID string) ([]EnvRow, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, workspace_id, service_id, key, value, secret, updated_at FROM env_vars
		WHERE workspace_id = ? AND service_id = ? ORDER BY key`, workspaceID, serviceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []EnvRow
	for rows.Next() {
		var e EnvRow
		if err := rows.Scan(&e.ID, &e.WorkspaceID, &e.ServiceID, &e.Key, &e.Value, &e.Secret, &e.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}

func ReplaceEnv(ctx context.Context, q Querier, workspaceID, serviceID string, rows []EnvRow) error {
	if _, err := q.ExecContext(ctx, `DELETE FROM env_vars WHERE workspace_id = ? AND service_id = ?`, workspaceID, serviceID); err != nil {
		return err
	}
	for _, e := range rows {
		if _, err := q.ExecContext(ctx, `INSERT INTO env_vars (id, workspace_id, service_id, key, value, secret, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			e.ID, e.WorkspaceID, e.ServiceID, e.Key, e.Value, e.Secret, e.UpdatedAt); err != nil {
			return err
		}
	}
	return nil
}

// CountSecrets counts stored secret settings (to tell whether a missing key would lose data).
func CountSecrets(ctx context.Context, q Querier) (int, error) {
	var n int
	err := q.QueryRowContext(ctx, `SELECT count(*) FROM env_vars WHERE secret = 1`).Scan(&n)
	return n, err
}

// DeploymentRow is a row of `deployments`.
type DeploymentRow struct {
	ID, WorkspaceID, ServiceID string
	Number                     int
	Trigger                    string
	Revision                   *contract.CommitRef
	Plan                       contract.Plan
	State                      string
	Error                      sql.NullString
	CreatedByUserID            sql.NullString
	CreatedAt                  int64
	StartedAt, FinishedAt      sql.NullInt64
}

const deploymentCols = `id, workspace_id, service_id, number, trigger, source_revision, plan, state, error, created_by_user_id, created_at, started_at, finished_at`

func scanDeployment(s interface{ Scan(...any) error }) (*DeploymentRow, error) {
	var d DeploymentRow
	var revision sql.NullString
	var plan string
	err := s.Scan(&d.ID, &d.WorkspaceID, &d.ServiceID, &d.Number, &d.Trigger, &revision, &plan, &d.State, &d.Error, &d.CreatedByUserID, &d.CreatedAt, &d.StartedAt, &d.FinishedAt)
	if err != nil {
		return nil, err
	}
	if revision.Valid && revision.String != "null" {
		d.Revision = &contract.CommitRef{}
		_ = json.Unmarshal([]byte(revision.String), d.Revision)
	}
	if err := json.Unmarshal([]byte(plan), &d.Plan); err != nil {
		return nil, err
	}
	d.Plan.Normalize()
	return &d, nil
}

func queryDeployments(ctx context.Context, q Querier, query string, args ...any) ([]DeploymentRow, error) {
	rows, err := q.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []DeploymentRow
	for rows.Next() {
		d, err := scanDeployment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *d)
	}
	return out, rows.Err()
}

func ListDeployments(ctx context.Context, q Querier, workspaceID, serviceID string, limit int) ([]DeploymentRow, error) {
	return queryDeployments(ctx, q, `SELECT `+deploymentCols+` FROM deployments WHERE workspace_id = ? AND service_id = ? ORDER BY number DESC LIMIT ?`,
		workspaceID, serviceID, limit)
}

func GetDeployment(ctx context.Context, q Querier, workspaceID, id string) (*DeploymentRow, error) {
	d, err := scanDeployment(q.QueryRowContext(ctx, `SELECT `+deploymentCols+` FROM deployments WHERE workspace_id = ? AND id = ?`, workspaceID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return d, err
}

func DeploymentsInState(ctx context.Context, q Querier, workspaceID string, states []string) ([]DeploymentRow, error) {
	marks := strings.TrimSuffix(strings.Repeat("?,", len(states)), ",")
	args := []any{workspaceID}
	for _, s := range states {
		args = append(args, s)
	}
	return queryDeployments(ctx, q, `SELECT `+deploymentCols+` FROM deployments WHERE workspace_id = ? AND state IN (`+marks+`)`, args...)
}

func NextDeploymentNumber(ctx context.Context, q Querier, workspaceID, serviceID string) (int, error) {
	var n sql.NullInt64
	err := q.QueryRowContext(ctx, `SELECT max(number) FROM deployments WHERE workspace_id = ? AND service_id = ?`, workspaceID, serviceID).Scan(&n)
	return int(n.Int64) + 1, err
}

func InsertDeployment(ctx context.Context, q Querier, d DeploymentRow) error {
	plan, _ := json.Marshal(d.Plan)
	var revision any
	if d.Revision != nil {
		raw, _ := json.Marshal(d.Revision)
		revision = string(raw)
	}
	_, err := q.ExecContext(ctx, `INSERT INTO deployments (`+deploymentCols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		d.ID, d.WorkspaceID, d.ServiceID, d.Number, d.Trigger, revision, string(plan), d.State, d.Error, d.CreatedByUserID, d.CreatedAt, d.StartedAt, d.FinishedAt)
	return err
}

// UpdateDeployment saves a deployment's state, error and times.
func UpdateDeployment(ctx context.Context, q Querier, d *DeploymentRow) error {
	_, err := q.ExecContext(ctx, `UPDATE deployments SET state = ?, error = ?, started_at = ?, finished_at = ? WHERE workspace_id = ? AND id = ?`,
		d.State, d.Error, d.StartedAt, d.FinishedAt, d.WorkspaceID, d.ID)
	return err
}

// UpdateService writes a service's editable fields.
func UpdateService(ctx context.Context, q Querier, s ServiceRow) error {
	var plan, limits any
	if s.Plan != nil {
		raw, _ := json.Marshal(s.Plan)
		plan = string(raw)
	}
	if s.Limits != nil {
		raw, _ := json.Marshal(s.Limits)
		limits = string(raw)
	}
	_, err := q.ExecContext(ctx, `UPDATE services SET kind = ?, driver = ?, plan = ?, restart_policy = ?, auto_start = ?, limits = ?, port = ?, updated_at = ?
		WHERE workspace_id = ? AND id = ?`, s.Kind, s.Driver, plan, s.RestartPolicy, s.AutoStart, limits, s.Port, s.UpdatedAt, s.WorkspaceID, s.ID)
	return err
}
