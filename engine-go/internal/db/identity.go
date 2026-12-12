package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Workspace is a row of `workspaces`.
type Workspace struct {
	ID            string
	Name          string
	OwnerUserID   sql.NullString
	SetupCodeHash sql.NullString
	CreatedAt     int64
}

// GetWorkspace returns the engine's workspace (there is one), or nil.
func GetWorkspace(ctx context.Context, q Querier) (*Workspace, error) {
	var w Workspace
	err := q.QueryRowContext(ctx,
		`SELECT id, name, owner_user_id, setup_code_hash, created_at FROM workspaces LIMIT 1`).
		Scan(&w.ID, &w.Name, &w.OwnerUserID, &w.SetupCodeHash, &w.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &w, err
}

func CreateWorkspace(ctx context.Context, q Querier, id, name string, at int64) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO workspaces (id, name, settings, created_at) VALUES (?, ?, '{}', ?)`, id, name, at)
	return err
}

// Role is a row of `roles`; Permissions is the decimal bitfield (ADR-0009).
type Role struct {
	ID, WorkspaceID, Name string
	Color                 sql.NullString
	Position              int
	Permissions           string
	CreatedAt             int64
}

func InsertRole(ctx context.Context, q Querier, r Role) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO roles (id, workspace_id, name, color, position, permissions, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		r.ID, r.WorkspaceID, r.Name, r.Color, r.Position, r.Permissions, r.CreatedAt)
	return err
}

// SetSetupCodeHash arms a new setup code, only while the workspace has no owner.
func SetSetupCodeHash(ctx context.Context, q Querier, workspaceID string, hash string) error {
	_, err := q.ExecContext(ctx,
		`UPDATE workspaces SET setup_code_hash = ? WHERE id = ? AND owner_user_id IS NULL`, hash, workspaceID)
	return err
}

// ClaimOwnership makes userID the owner if hash is the current, unclaimed code. The single
// conditional UPDATE is the gate: two concurrent redemptions cannot both win.
func ClaimOwnership(ctx context.Context, q Querier, hash, userID string) (string, error) {
	var id string
	err := q.QueryRowContext(ctx,
		`UPDATE workspaces SET owner_user_id = ?, setup_code_hash = NULL
		 WHERE setup_code_hash = ? AND owner_user_id IS NULL RETURNING id`, userID, hash).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return id, err
}

func InsertUser(ctx context.Context, q Querier, id, workspaceID, displayName string, at int64) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO users (id, workspace_id, display_name, created_at) VALUES (?, ?, ?, ?)`,
		id, workspaceID, displayName, at)
	return err
}

// User is a row of `users`.
type User struct {
	ID, DisplayName string
	DisabledAt      sql.NullInt64
}

func GetUser(ctx context.Context, q Querier, workspaceID, id string) (*User, error) {
	var u User
	err := q.QueryRowContext(ctx,
		`SELECT id, display_name, disabled_at FROM users WHERE workspace_id = ? AND id = ?`, workspaceID, id).
		Scan(&u.ID, &u.DisplayName, &u.DisabledAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &u, err
}

func InsertDevice(ctx context.Context, q Querier, id, workspaceID, userID, name, platform string, at int64) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO devices (id, workspace_id, user_id, name, platform, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		id, workspaceID, userID, name, platform, at)
	return err
}

func TouchDevice(ctx context.Context, q Querier, workspaceID, deviceID string, at int64) error {
	_, err := q.ExecContext(ctx,
		`UPDATE devices SET last_seen_at = ? WHERE workspace_id = ? AND id = ?`, at, workspaceID, deviceID)
	return err
}

func RevokeDevice(ctx context.Context, q Querier, workspaceID, deviceID string, at int64) error {
	_, err := q.ExecContext(ctx,
		`UPDATE devices SET revoked_at = ? WHERE workspace_id = ? AND id = ? AND revoked_at IS NULL`, at, workspaceID, deviceID)
	return err
}

func InsertRefreshToken(ctx context.Context, q Querier, id, workspaceID, deviceID, hash string, at, expiresAt int64) error {
	_, err := q.ExecContext(ctx,
		`INSERT INTO refresh_tokens (id, workspace_id, device_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
		id, workspaceID, deviceID, hash, at, expiresAt)
	return err
}

// RefreshToken is a refresh token with its device's and user's state.
type RefreshToken struct {
	ID, WorkspaceID, DeviceID, UserID string
	ExpiresAt                         int64
	RotatedAt                         sql.NullInt64
	DeviceRevokedAt, UserDisabledAt   sql.NullInt64
}

func FindRefreshToken(ctx context.Context, q Querier, hash string) (*RefreshToken, error) {
	var t RefreshToken
	err := q.QueryRowContext(ctx, `
		SELECT r.id, r.workspace_id, r.device_id, d.user_id, r.expires_at, r.rotated_at, d.revoked_at, u.disabled_at
		FROM refresh_tokens r
		JOIN devices d ON d.id = r.device_id AND d.workspace_id = r.workspace_id
		JOIN users u ON u.id = d.user_id AND u.workspace_id = d.workspace_id
		WHERE r.token_hash = ?`, hash).
		Scan(&t.ID, &t.WorkspaceID, &t.DeviceID, &t.UserID, &t.ExpiresAt, &t.RotatedAt, &t.DeviceRevokedAt, &t.UserDisabledAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &t, err
}

// MarkRotated marks a refresh token used; false when another use got there first.
func MarkRotated(ctx context.Context, q Querier, id string, at int64) (bool, error) {
	res, err := q.ExecContext(ctx,
		`UPDATE refresh_tokens SET rotated_at = ? WHERE id = ? AND rotated_at IS NULL`, at, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// MemberRolePermissions lists the permission bitfields of a member's roles.
func MemberRolePermissions(ctx context.Context, q Querier, workspaceID, userID string) ([]string, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT r.permissions FROM member_roles m
		JOIN roles r ON r.id = m.role_id AND r.workspace_id = m.workspace_id
		WHERE m.workspace_id = ? AND m.user_id = ?`, workspaceID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Audit is one audit trail entry.
type Audit struct {
	ID, WorkspaceID         string
	ActorUserID, ActorDevID string
	Action, Target          string
	Metadata                map[string]any
	At                      int64
}

func AppendAudit(ctx context.Context, q Querier, a Audit) error {
	meta := a.Metadata
	if meta == nil {
		meta = map[string]any{}
	}
	raw, _ := json.Marshal(meta)
	_, err := q.ExecContext(ctx,
		`INSERT INTO audit_events (id, workspace_id, actor_user_id, actor_device_id, action, target, metadata, at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		a.ID, a.WorkspaceID, nullable(a.ActorUserID), nullable(a.ActorDevID), a.Action, nullable(a.Target), string(raw), a.At)
	return err
}

func nullable(s string) any {
	if s == "" {
		return nil
	}
	return s
}

// Device is a row of `devices`.
type Device struct {
	ID, WorkspaceID, UserID, Name, Platform string
	CreatedAt                               int64
	LastSeenAt, RevokedAt                   sql.NullInt64
}

const deviceCols = `id, workspace_id, user_id, name, platform, created_at, last_seen_at, revoked_at`

func scanDevice(s interface{ Scan(...any) error }) (*Device, error) {
	var d Device
	err := s.Scan(&d.ID, &d.WorkspaceID, &d.UserID, &d.Name, &d.Platform, &d.CreatedAt, &d.LastSeenAt, &d.RevokedAt)
	return &d, err
}

func GetDevice(ctx context.Context, q Querier, workspaceID, id string) (*Device, error) {
	d, err := scanDevice(q.QueryRowContext(ctx, `SELECT `+deviceCols+` FROM devices WHERE workspace_id = ? AND id = ?`, workspaceID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return d, err
}

// ExpireRefreshTokens ends a device's unused refresh tokens.
func ExpireRefreshTokens(ctx context.Context, q Querier, workspaceID, deviceID string, at int64) error {
	_, err := q.ExecContext(ctx, `UPDATE refresh_tokens SET expires_at = ? WHERE workspace_id = ? AND device_id = ? AND rotated_at IS NULL`,
		at, workspaceID, deviceID)
	return err
}

// WorkspaceSettings is the workspace's settings object (JSON), keys this engine doesn't know
// included, so writing one back keeps them.
func WorkspaceSettings(ctx context.Context, q Querier) (string, map[string]json.RawMessage, error) {
	var id string
	var raw sql.NullString
	err := q.QueryRowContext(ctx, `SELECT id, settings FROM workspaces LIMIT 1`).Scan(&id, &raw)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, nil
	}
	if err != nil {
		return "", nil, err
	}
	out := map[string]json.RawMessage{}
	if raw.Valid && raw.String != "" && raw.String != "null" {
		_ = json.Unmarshal([]byte(raw.String), &out)
	}
	return id, out, nil
}

func SetWorkspaceSettings(ctx context.Context, q Querier, workspaceID string, settings map[string]json.RawMessage) error {
	raw, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	_, err = q.ExecContext(ctx, `UPDATE workspaces SET settings = ? WHERE id = ?`, string(raw), workspaceID)
	return err
}
