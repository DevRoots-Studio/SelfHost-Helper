// Package team is roles, members, invites, devices and the audit log
// (07-identity-and-permissions). The API's access gate has checked the procedure's permission;
// this enforces the hierarchy: members manage only roles and members ranked below them, and
// grant only permissions they hold.
package team

import (
	"context"
	"database/sql"
	"math"
	"math/big"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/auth"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
)

// Error is a failure fit for the caller, with an oRPC error code.
type Error struct {
	Code    string
	Message string
	Data    map[string]any
}

func (e *Error) Error() string { return e.Message }

func notFound(what string) error { return &Error{Code: "NOT_FOUND", Message: what + " not found"} }

var messages = map[string]string{
	"ROLE_NOT_BELOW_ACTOR":            "You can only manage roles below your highest role",
	"MEMBER_NOT_BELOW_ACTOR":          "You can only manage members ranked below you",
	"CANNOT_GRANT_UNHELD_PERMISSIONS": "You can only grant permissions you have yourself",
	"CANNOT_MANAGE_OWNER":             "The workspace owner cannot be changed this way",
	"CANNOT_MANAGE_SELF":              "You cannot change your own membership",
}

func forbid(violation string) error {
	if violation == "" {
		return nil
	}
	return &Error{Code: "FORBIDDEN", Message: messages[violation], Data: map[string]any{"reason": violation}}
}

// Caller is who is calling.
type Caller struct {
	WorkspaceID, UserID, DeviceID string
	IsOwner                       bool
	Permissions                   uint64
}

// Bits is a permission bitfield as stored: the decimal string, its low 64 bits, and whether
// any bit beyond them is set (unknown to this engine, so only a full administrator grants it).
type Bits struct {
	Text string
	Low  uint64
	High bool
}

// ParseBits reads a decimal bitfield; ok is false when it isn't one.
func ParseBits(s string) (Bits, bool) {
	n, ok := new(big.Int).SetString(s, 10)
	if !ok || n.Sign() < 0 || (len(s) > 1 && s[0] == '0') {
		return Bits{}, false
	}
	low := new(big.Int).And(n, new(big.Int).SetUint64(math.MaxUint64)).Uint64()
	return Bits{Text: s, Low: low, High: n.BitLen() > 64}, true
}

type actor struct {
	userID      string
	isOwner     bool
	permissions uint64
	positions   []int
}

type granted struct {
	position int
	bits     Bits
}

func rank(isOwner bool, positions []int) float64 {
	if isOwner {
		return math.Inf(1)
	}
	if len(positions) == 0 {
		return math.Inf(-1)
	}
	best := positions[0]
	for _, p := range positions {
		best = max(best, p)
	}
	return float64(best)
}

func checkRole(a actor, role granted) string {
	if float64(role.position) >= rank(a.isOwner, a.positions) {
		return "ROLE_NOT_BELOW_ACTOR"
	}
	if a.permissions != contract.AllPermissions && (role.bits.Low&^a.permissions != 0 || role.bits.High) {
		return "CANNOT_GRANT_UNHELD_PERMISSIONS"
	}
	return ""
}

func checkMember(a actor, targetID string, targetOwner bool, targetPositions []int, roles []granted) string {
	if targetOwner {
		return "CANNOT_MANAGE_OWNER"
	}
	if targetID == a.userID && !a.isOwner {
		return "CANNOT_MANAGE_SELF"
	}
	if rank(false, targetPositions) >= rank(a.isOwner, a.positions) {
		return "MEMBER_NOT_BELOW_ACTOR"
	}
	for _, r := range roles {
		if v := checkRole(a, r); v != "" {
			return v
		}
	}
	return ""
}

func asGranted(r db.Role) granted {
	b, ok := ParseBits(r.Permissions)
	if !ok {
		b = Bits{Text: r.Permissions}
	}
	return granted{r.Position, b}
}

// Service is the team API.
type Service struct {
	DB     *db.DB
	Auth   *auth.Service
	Events *events.Bus
}

func nowMs() int64 { return time.Now().UnixMilli() }

func (s *Service) changed(c Caller, change string) {
	if s.Events != nil {
		s.Events.Emit("team.changed", c.WorkspaceID, map[string]any{"change": change})
	}
}

func (s *Service) audit(ctx context.Context, q db.Querier, c Caller, action, target string, meta map[string]any) error {
	return db.AppendAudit(ctx, q, db.Audit{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ActorUserID: c.UserID,
		ActorDevID: c.DeviceID, Action: action, Target: target, Metadata: meta, At: nowMs()})
}

func (s *Service) actor(ctx context.Context, q db.Querier, c Caller) (actor, error) {
	roleIDs, err := db.MemberRoleIDs(ctx, q, c.WorkspaceID, c.UserID)
	if err != nil {
		return actor{}, err
	}
	roles, err := db.GetRoles(ctx, q, c.WorkspaceID, roleIDs)
	if err != nil {
		return actor{}, err
	}
	a := actor{userID: c.UserID, isOwner: c.IsOwner, permissions: c.Permissions}
	for _, r := range roles {
		a.positions = append(a.positions, r.Position)
	}
	return a, nil
}

type target struct {
	id        string
	isOwner   bool
	positions []int
}

func (s *Service) member(ctx context.Context, q db.Querier, c Caller, userID string) (target, error) {
	user, err := db.GetUser(ctx, q, c.WorkspaceID, userID)
	if err != nil {
		return target{}, err
	}
	if user == nil || user.DisabledAt.Valid {
		return target{}, notFound("Member")
	}
	ws, err := db.GetWorkspace(ctx, q)
	if err != nil {
		return target{}, err
	}
	roleIDs, err := db.MemberRoleIDs(ctx, q, c.WorkspaceID, userID)
	if err != nil {
		return target{}, err
	}
	roles, err := db.GetRoles(ctx, q, c.WorkspaceID, roleIDs)
	if err != nil {
		return target{}, err
	}
	t := target{id: userID, isOwner: ws != nil && ws.OwnerUserID.Valid && ws.OwnerUserID.String == userID}
	for _, r := range roles {
		t.positions = append(t.positions, r.Position)
	}
	return t, nil
}

// --- roles ------------------------------------------------------------------------------

// Role is a role as the API returns it.
type Role struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	Color       *string `json:"color"`
	Position    int     `json:"position"`
	Permissions string  `json:"permissions"`
	CreatedAt   int64   `json:"createdAt"`
}

func toRole(r db.Role) Role {
	out := Role{ID: r.ID, Name: r.Name, Position: r.Position, Permissions: r.Permissions, CreatedAt: r.CreatedAt}
	if r.Color.Valid {
		out.Color = &r.Color.String
	}
	return out
}

func (s *Service) ListRoles(ctx context.Context, c Caller) ([]Role, error) {
	rows, err := db.ListRoles(ctx, s.DB, c.WorkspaceID)
	if err != nil {
		return nil, err
	}
	out := []Role{}
	for _, r := range rows {
		out = append(out, toRole(r))
	}
	return out, nil
}

// RoleFields is a role's editable fields; for an update, nil leaves one as it is.
type RoleFields struct {
	Name        *string
	Color       **string
	Position    *int
	Permissions *Bits
}

func nameTaken(ctx context.Context, q db.Querier, workspaceID, name string) error {
	roles, err := db.ListRoles(ctx, q, workspaceID)
	if err != nil {
		return err
	}
	for _, r := range roles {
		if strings.EqualFold(r.Name, name) {
			return &Error{Code: "CONFLICT", Message: `A role named "` + name + `" already exists`}
		}
	}
	return nil
}

func (s *Service) CreateRole(ctx context.Context, c Caller, in RoleFields) (Role, error) {
	row := db.Role{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, Name: *in.Name, Position: *in.Position,
		Permissions: in.Permissions.Text, CreatedAt: nowMs()}
	if *in.Color != nil {
		row.Color = sql.NullString{String: **in.Color, Valid: true}
	}
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		a, err := s.actor(ctx, tx, c)
		if err != nil {
			return err
		}
		if err := forbid(checkRole(a, granted{row.Position, *in.Permissions})); err != nil {
			return err
		}
		if err := nameTaken(ctx, tx, c.WorkspaceID, row.Name); err != nil {
			return err
		}
		if err := db.InsertRole(ctx, tx, row); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "role.created", row.ID, map[string]any{"name": row.Name})
	})
	if err != nil {
		return Role{}, err
	}
	s.changed(c, "roles")
	return toRole(row), nil
}

func (s *Service) role(ctx context.Context, q db.Querier, workspaceID, id string) (db.Role, error) {
	roles, err := db.GetRoles(ctx, q, workspaceID, []string{id})
	if err != nil {
		return db.Role{}, err
	}
	if len(roles) == 0 {
		return db.Role{}, notFound("Role")
	}
	return roles[0], nil
}

func (s *Service) UpdateRole(ctx context.Context, c Caller, id string, in RoleFields) (Role, error) {
	var next db.Role
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		a, err := s.actor(ctx, tx, c)
		if err != nil {
			return err
		}
		current, err := s.role(ctx, tx, c.WorkspaceID, id)
		if err != nil {
			return err
		}
		// The role must be manageable both as it is now and as it will be.
		if err := forbid(checkRole(a, asGranted(current))); err != nil {
			return err
		}
		next = current
		changes := []string{}
		if in.Name != nil {
			next.Name = *in.Name
			changes = append(changes, "name")
		}
		if in.Color != nil {
			next.Color = sql.NullString{}
			if *in.Color != nil {
				next.Color = sql.NullString{String: **in.Color, Valid: true}
			}
			changes = append(changes, "color")
		}
		if in.Position != nil {
			next.Position = *in.Position
			changes = append(changes, "position")
		}
		if in.Permissions != nil {
			next.Permissions = in.Permissions.Text
			changes = append(changes, "permissions")
		}
		if err := forbid(checkRole(a, asGranted(next))); err != nil {
			return err
		}
		if in.Name != nil && *in.Name != current.Name {
			if err := nameTaken(ctx, tx, c.WorkspaceID, *in.Name); err != nil {
				return err
			}
		}
		if err := db.UpdateRole(ctx, tx, next); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "role.updated", id, map[string]any{"changes": changes})
	})
	if err != nil {
		return Role{}, err
	}
	s.changed(c, "roles")
	return toRole(next), nil
}

func (s *Service) DeleteRole(ctx context.Context, c Caller, id string) (map[string]string, error) {
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		a, err := s.actor(ctx, tx, c)
		if err != nil {
			return err
		}
		current, err := s.role(ctx, tx, c.WorkspaceID, id)
		if err != nil {
			return err
		}
		if err := forbid(checkRole(a, asGranted(current))); err != nil {
			return err
		}
		if err := db.DeleteRole(ctx, tx, c.WorkspaceID, id); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "role.deleted", id, map[string]any{"name": current.Name})
	})
	if err != nil {
		return nil, err
	}
	s.changed(c, "roles")
	return map[string]string{"id": id}, nil
}

// --- members ----------------------------------------------------------------------------

// Member is a member as the API returns them.
type Member struct {
	ID          string   `json:"id"`
	DisplayName string   `json:"displayName"`
	IsOwner     bool     `json:"isOwner"`
	RoleIDs     []string `json:"roleIds"`
	CreatedAt   int64    `json:"createdAt"`
}

func (s *Service) ListMembers(ctx context.Context, c Caller) ([]Member, error) {
	ws, err := db.GetWorkspace(ctx, s.DB)
	if err != nil {
		return nil, err
	}
	rows, err := db.ListMembers(ctx, s.DB, c.WorkspaceID)
	if err != nil {
		return nil, err
	}
	out := []Member{}
	for _, m := range rows {
		out = append(out, Member{ID: m.ID, DisplayName: m.DisplayName, RoleIDs: m.RoleIDs, CreatedAt: m.CreatedAt,
			IsOwner: ws != nil && ws.OwnerUserID.Valid && ws.OwnerUserID.String == m.ID})
	}
	return out, nil
}

func unique(list []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, s := range list {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func (s *Service) SetMemberRoles(ctx context.Context, c Caller, userID string, roleIDs []string) (Member, error) {
	roleIDs = unique(roleIDs)
	var out Member
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		a, err := s.actor(ctx, tx, c)
		if err != nil {
			return err
		}
		t, err := s.member(ctx, tx, c, userID)
		if err != nil {
			return err
		}
		given, err := db.GetRoles(ctx, tx, c.WorkspaceID, roleIDs)
		if err != nil {
			return err
		}
		if len(given) != len(roleIDs) {
			return notFound("Role")
		}
		// Roles being removed must be manageable too.
		current, err := db.MemberRoleIDs(ctx, tx, c.WorkspaceID, userID)
		if err != nil {
			return err
		}
		var dropped []string
		for _, id := range current {
			if !contains(roleIDs, id) {
				dropped = append(dropped, id)
			}
		}
		removed, err := db.GetRoles(ctx, tx, c.WorkspaceID, dropped)
		if err != nil {
			return err
		}
		var all []granted
		for _, r := range append(given, removed...) {
			all = append(all, asGranted(r))
		}
		if err := forbid(checkMember(a, t.id, t.isOwner, t.positions, all)); err != nil {
			return err
		}
		if err := db.SetMemberRoles(ctx, tx, c.WorkspaceID, userID, roleIDs); err != nil {
			return err
		}
		if err := s.audit(ctx, tx, c, "member.roles_changed", userID, map[string]any{"roleIds": roleIDs}); err != nil {
			return err
		}
		user, err := db.GetUser(ctx, tx, c.WorkspaceID, userID)
		if err != nil {
			return err
		}
		created, err := userCreatedAt(ctx, tx, c.WorkspaceID, userID)
		out = Member{ID: userID, DisplayName: user.DisplayName, RoleIDs: roleIDs, CreatedAt: created}
		return err
	})
	if err != nil {
		return Member{}, err
	}
	s.changed(c, "members")
	return out, nil
}

func userCreatedAt(ctx context.Context, q db.Querier, workspaceID, userID string) (int64, error) {
	var at int64
	err := q.QueryRowContext(ctx, `SELECT created_at FROM users WHERE workspace_id = ? AND id = ?`, workspaceID, userID).Scan(&at)
	return at, err
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func (s *Service) RemoveMember(ctx context.Context, c Caller, userID string) (map[string]string, error) {
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		a, err := s.actor(ctx, tx, c)
		if err != nil {
			return err
		}
		t, err := s.member(ctx, tx, c, userID)
		if err != nil {
			return err
		}
		if err := forbid(checkMember(a, t.id, t.isOwner, t.positions, nil)); err != nil {
			return err
		}
		if err := db.RemoveMember(ctx, tx, c.WorkspaceID, userID, nowMs()); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "member.removed", userID, map[string]any{})
	})
	if err != nil {
		return nil, err
	}
	s.Auth.RevokeUser(userID)
	s.changed(c, "members")
	return map[string]string{"id": userID}, nil
}

// --- invites ----------------------------------------------------------------------------

// CreatedInvite is a new invite with its code, shown once.
type CreatedInvite struct {
	db.Invite
	Code string  `json:"code"`
	Link *string `json:"link"`
}

func (s *Service) CreateInvite(ctx context.Context, c Caller, roleIDs []string, expiresInHours int) (CreatedInvite, error) {
	roleIDs = unique(roleIDs)
	code := auth.ShortCode()
	var out CreatedInvite
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		a, err := s.actor(ctx, tx, c)
		if err != nil {
			return err
		}
		roles, err := db.GetRoles(ctx, tx, c.WorkspaceID, roleIDs)
		if err != nil {
			return err
		}
		if len(roles) != len(roleIDs) {
			return notFound("Role")
		}
		// An invitee is a new, role-less member: the inviter may only hand out roles below them.
		var all []granted
		for _, r := range roles {
			all = append(all, asGranted(r))
		}
		if err := forbid(checkMember(a, "", false, nil, all)); err != nil {
			return err
		}
		at := nowMs()
		inv := db.Invite{ID: ids.UUIDv7(), RoleIDs: roleIDs, CreatedByUserID: c.UserID, CreatedAt: at,
			ExpiresAt: at + int64(expiresInHours)*3600_000}
		if err := db.InsertInvite(ctx, tx, c.WorkspaceID, auth.Hash(code), inv); err != nil {
			return err
		}
		out = CreatedInvite{Invite: inv, Code: code}
		return s.audit(ctx, tx, c, "invite.created", inv.ID, map[string]any{"roleIds": roleIDs})
	})
	if err != nil {
		return CreatedInvite{}, err
	}
	s.changed(c, "invites")
	return out, nil
}

func (s *Service) ListInvites(ctx context.Context, c Caller) ([]db.Invite, error) {
	return db.ListPendingInvites(ctx, s.DB, c.WorkspaceID, nowMs())
}

func (s *Service) RevokeInvite(ctx context.Context, c Caller, id string) (map[string]string, error) {
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		ok, err := db.RevokeInvite(ctx, tx, c.WorkspaceID, id, nowMs())
		if err != nil {
			return err
		}
		if !ok {
			return notFound("Pending invite")
		}
		return s.audit(ctx, tx, c, "invite.revoked", id, map[string]any{})
	})
	if err != nil {
		return nil, err
	}
	s.changed(c, "invites")
	return map[string]string{"id": id}, nil
}

// --- devices ----------------------------------------------------------------------------

// Device is a paired device as the API returns it.
type Device struct {
	ID         string `json:"id"`
	UserID     string `json:"userId"`
	Name       string `json:"name"`
	Platform   string `json:"platform"`
	CreatedAt  int64  `json:"createdAt"`
	LastSeenAt *int64 `json:"lastSeenAt"`
	Current    bool   `json:"current"`
}

func (s *Service) ListDevices(ctx context.Context, c Caller, all bool) ([]Device, error) {
	if all && c.Permissions&contract.ManageMembers == 0 {
		return nil, &Error{Code: "FORBIDDEN", Message: "Missing permission"}
	}
	user := c.UserID
	if all {
		user = ""
	}
	rows, err := db.ListDevices(ctx, s.DB, c.WorkspaceID, user)
	if err != nil {
		return nil, err
	}
	out := []Device{}
	for _, d := range rows {
		dev := Device{ID: d.ID, UserID: d.UserID, Name: d.Name, Platform: d.Platform, CreatedAt: d.CreatedAt, Current: d.ID == c.DeviceID}
		if d.LastSeenAt.Valid {
			dev.LastSeenAt = &d.LastSeenAt.Int64
		}
		out = append(out, dev)
	}
	return out, nil
}

func (s *Service) RevokeDevice(ctx context.Context, c Caller, deviceID string) (map[string]string, error) {
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		d, err := db.GetDevice(ctx, tx, c.WorkspaceID, deviceID)
		if err != nil {
			return err
		}
		if d == nil || d.RevokedAt.Valid {
			return notFound("Device")
		}
		if d.UserID != c.UserID {
			if c.Permissions&contract.ManageMembers == 0 {
				return notFound("Device")
			}
			a, err := s.actor(ctx, tx, c)
			if err != nil {
				return err
			}
			t, err := s.member(ctx, tx, c, d.UserID)
			if err != nil {
				return err
			}
			if err := forbid(checkMember(a, t.id, t.isOwner, t.positions, nil)); err != nil {
				return err
			}
		}
		if err := db.RevokeDevice(ctx, tx, c.WorkspaceID, deviceID, nowMs()); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "device.revoked", deviceID, map[string]any{"userId": d.UserID})
	})
	if err != nil {
		return nil, err
	}
	s.Auth.RevokeDevice(deviceID)
	s.changed(c, "devices")
	return map[string]string{"id": deviceID}, nil
}

// --- audit ------------------------------------------------------------------------------

func (s *Service) ListAudit(ctx context.Context, c Caller, limit int, before string) ([]db.AuditEvent, error) {
	return db.ListAudit(ctx, s.DB, c.WorkspaceID, limit, before)
}
