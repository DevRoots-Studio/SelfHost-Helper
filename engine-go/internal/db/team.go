package db

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

func placeholders(n int) string { return strings.TrimSuffix(strings.Repeat("?,", n), ",") }

func scanRoles(rows *sql.Rows, err error) ([]Role, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Role
	for rows.Next() {
		var r Role
		if err := rows.Scan(&r.ID, &r.WorkspaceID, &r.Name, &r.Color, &r.Position, &r.Permissions, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

const roleCols = `id, workspace_id, name, color, position, permissions, created_at`

// ListRoles lists the workspace's roles, most senior first.
func ListRoles(ctx context.Context, q Querier, workspaceID string) ([]Role, error) {
	return scanRoles(q.QueryContext(ctx, `SELECT `+roleCols+` FROM roles WHERE workspace_id = ? ORDER BY position DESC`, workspaceID))
}

// GetRoles returns the roles of those ids that exist.
func GetRoles(ctx context.Context, q Querier, workspaceID string, ids []string) ([]Role, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	args := []any{workspaceID}
	for _, id := range ids {
		args = append(args, id)
	}
	return scanRoles(q.QueryContext(ctx, `SELECT `+roleCols+` FROM roles WHERE workspace_id = ? AND id IN (`+placeholders(len(ids))+`)`, args...))
}

func UpdateRole(ctx context.Context, q Querier, r Role) error {
	_, err := q.ExecContext(ctx, `UPDATE roles SET name = ?, color = ?, position = ?, permissions = ? WHERE workspace_id = ? AND id = ?`,
		r.Name, r.Color, r.Position, r.Permissions, r.WorkspaceID, r.ID)
	return err
}

// DeleteRole deletes the role and every assignment of it.
func DeleteRole(ctx context.Context, q Querier, workspaceID, id string) error {
	if _, err := q.ExecContext(ctx, `DELETE FROM member_roles WHERE workspace_id = ? AND role_id = ?`, workspaceID, id); err != nil {
		return err
	}
	_, err := q.ExecContext(ctx, `DELETE FROM roles WHERE workspace_id = ? AND id = ?`, workspaceID, id)
	return err
}

// Member is an active member with their role ids.
type Member struct {
	ID, DisplayName string
	CreatedAt       int64
	RoleIDs         []string
}

// ListMembers lists active members, oldest first.
func ListMembers(ctx context.Context, q Querier, workspaceID string) ([]Member, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, display_name, created_at FROM users WHERE workspace_id = ? AND disabled_at IS NULL ORDER BY created_at`, workspaceID)
	if err != nil {
		return nil, err
	}
	var out []Member
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.ID, &m.DisplayName, &m.CreatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		m.RoleIDs = []string{}
		out = append(out, m)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	links, err := q.QueryContext(ctx, `SELECT user_id, role_id FROM member_roles WHERE workspace_id = ?`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer links.Close()
	for links.Next() {
		var user, role string
		if err := links.Scan(&user, &role); err != nil {
			return nil, err
		}
		for i := range out {
			if out[i].ID == user {
				out[i].RoleIDs = append(out[i].RoleIDs, role)
			}
		}
	}
	return out, links.Err()
}

func MemberRoleIDs(ctx context.Context, q Querier, workspaceID, userID string) ([]string, error) {
	rows, err := q.QueryContext(ctx, `SELECT role_id FROM member_roles WHERE workspace_id = ? AND user_id = ?`, workspaceID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func SetMemberRoles(ctx context.Context, q Querier, workspaceID, userID string, roleIDs []string) error {
	if _, err := q.ExecContext(ctx, `DELETE FROM member_roles WHERE workspace_id = ? AND user_id = ?`, workspaceID, userID); err != nil {
		return err
	}
	for _, id := range roleIDs {
		if _, err := q.ExecContext(ctx, `INSERT INTO member_roles (workspace_id, user_id, role_id) VALUES (?, ?, ?)`, workspaceID, userID, id); err != nil {
			return err
		}
	}
	return nil
}

// RemoveMember disables the user, drops their roles and revokes their devices.
func RemoveMember(ctx context.Context, q Querier, workspaceID, userID string, at int64) error {
	for _, stmt := range []struct {
		query string
		args  []any
	}{
		{`UPDATE users SET disabled_at = ? WHERE workspace_id = ? AND id = ?`, []any{at, workspaceID, userID}},
		{`DELETE FROM member_roles WHERE workspace_id = ? AND user_id = ?`, []any{workspaceID, userID}},
		{`UPDATE devices SET revoked_at = ? WHERE workspace_id = ? AND user_id = ? AND revoked_at IS NULL`, []any{at, workspaceID, userID}},
	} {
		if _, err := q.ExecContext(ctx, stmt.query, stmt.args...); err != nil {
			return err
		}
	}
	return nil
}

// Invite is a pending invite as listed.
type Invite struct {
	ID              string   `json:"id"`
	RoleIDs         []string `json:"roleIds"`
	CreatedByUserID string   `json:"createdByUserId"`
	CreatedAt       int64    `json:"createdAt"`
	ExpiresAt       int64    `json:"expiresAt"`
}

func InsertInvite(ctx context.Context, q Querier, workspaceID, codeHash string, inv Invite) error {
	roles, _ := json.Marshal(inv.RoleIDs)
	_, err := q.ExecContext(ctx, `INSERT INTO invites (id, workspace_id, code_hash, role_ids, created_by_user_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		inv.ID, workspaceID, codeHash, string(roles), inv.CreatedByUserID, inv.CreatedAt, inv.ExpiresAt)
	return err
}

func ListPendingInvites(ctx context.Context, q Querier, workspaceID string, now int64) ([]Invite, error) {
	rows, err := q.QueryContext(ctx, `SELECT id, role_ids, created_by_user_id, created_at, expires_at FROM invites
		WHERE workspace_id = ? AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at > ? ORDER BY created_at DESC`, workspaceID, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Invite{}
	for rows.Next() {
		var inv Invite
		var roles string
		if err := rows.Scan(&inv.ID, &roles, &inv.CreatedByUserID, &inv.CreatedAt, &inv.ExpiresAt); err != nil {
			return nil, err
		}
		if json.Unmarshal([]byte(roles), &inv.RoleIDs) != nil || inv.RoleIDs == nil {
			inv.RoleIDs = []string{}
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

// ClaimInvite redeems a pending invite with one conditional UPDATE, so a code works once.
// Returns the invite's id, workspace and roles, or empty when the code doesn't work.
func ClaimInvite(ctx context.Context, q Querier, codeHash, userID string, now int64) (id, workspaceID string, roleIDs []string, err error) {
	var roles string
	err = q.QueryRowContext(ctx, `UPDATE invites SET redeemed_at = ?, redeemed_by_user_id = ?
		WHERE code_hash = ? AND redeemed_at IS NULL AND revoked_at IS NULL AND expires_at > ?
		RETURNING id, workspace_id, role_ids`, now, userID, codeHash, now).Scan(&id, &workspaceID, &roles)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil, nil
	}
	if err == nil {
		_ = json.Unmarshal([]byte(roles), &roleIDs)
	}
	return id, workspaceID, roleIDs, err
}

func RevokeInvite(ctx context.Context, q Querier, workspaceID, id string, at int64) (bool, error) {
	res, err := q.ExecContext(ctx, `UPDATE invites SET revoked_at = ? WHERE workspace_id = ? AND id = ? AND redeemed_at IS NULL AND revoked_at IS NULL`,
		at, workspaceID, id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// ListDevices lists active devices, of one user or (userID "") everyone's.
func ListDevices(ctx context.Context, q Querier, workspaceID, userID string) ([]Device, error) {
	query := `SELECT ` + deviceCols + ` FROM devices WHERE workspace_id = ? AND revoked_at IS NULL`
	args := []any{workspaceID}
	if userID != "" {
		query += ` AND user_id = ?`
		args = append(args, userID)
	}
	rows, err := q.QueryContext(ctx, query+` ORDER BY created_at`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Device
	for rows.Next() {
		d, err := scanDevice(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *d)
	}
	return out, rows.Err()
}

// AuditEvent is an audit log entry as listed.
type AuditEvent struct {
	ID            string          `json:"id"`
	ActorUserID   *string         `json:"actorUserId"`
	ActorDeviceID *string         `json:"actorDeviceId"`
	Action        string          `json:"action"`
	Target        *string         `json:"target"`
	Metadata      json.RawMessage `json:"metadata"`
	At            int64           `json:"at"`
}

// ListAudit lists the newest events first; before (an event id) pages back.
func ListAudit(ctx context.Context, q Querier, workspaceID string, limit int, before string) ([]AuditEvent, error) {
	query := `SELECT id, actor_user_id, actor_device_id, action, target, metadata, at FROM audit_events WHERE workspace_id = ?`
	args := []any{workspaceID}
	if before != "" {
		query += ` AND id < ?`
		args = append(args, before)
	}
	args = append(args, limit)
	rows, err := q.QueryContext(ctx, query+` ORDER BY id DESC LIMIT ?`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AuditEvent{}
	for rows.Next() {
		var e AuditEvent
		var user, device, target sql.NullString
		var meta string
		if err := rows.Scan(&e.ID, &user, &device, &e.Action, &target, &meta, &e.At); err != nil {
			return nil, err
		}
		if user.Valid {
			e.ActorUserID = &user.String
		}
		if device.Valid {
			e.ActorDeviceID = &device.String
		}
		if target.Valid {
			e.Target = &target.String
		}
		if !json.Valid([]byte(meta)) || !strings.HasPrefix(strings.TrimSpace(meta), "{") {
			meta = "{}"
		}
		e.Metadata = json.RawMessage(meta)
		out = append(out, e)
	}
	return out, rows.Err()
}
