// Package backups is workspace backups (ADR-0051): every table worth keeping, with secrets sealed
// by a passphrase instead of the engine's key, gzipped JSON. A backup made by either engine opens
// in the other.
package backups

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
)

type kind byte

const (
	text kind = iota
	integer
	boolean
	jsonText
)

type column struct {
	key, name string // the TypeScript engine's field name, and the SQL column
	kind      kind
}

type table struct {
	key, name string
	columns   []column
}

func cols(spec string) []column {
	var out []column
	for _, c := range strings.Fields(spec) {
		parts := strings.Split(c, ":")
		k := map[string]kind{"s": text, "i": integer, "b": boolean, "j": jsonText}[parts[2]]
		out = append(out, column{parts[0], parts[1], k})
	}
	return out
}

// tables are the backed-up tables (packages/db queries/backup.ts), in an order where nothing
// refers to a later one; their fields as Drizzle names and types them (schema/sqlite.ts). Left
// out: jobs (transient) and service_metrics (bulky, rebuilt as apps run).
var tables = []table{
	{"workspaces", "workspaces", cols("id:id:s name:name:s ownerUserId:owner_user_id:s setupCodeHash:setup_code_hash:s settings:settings:j createdAt:created_at:i")},
	{"users", "users", cols("id:id:s workspaceId:workspace_id:s displayName:display_name:s createdAt:created_at:i disabledAt:disabled_at:i")},
	{"devices", "devices", cols("id:id:s workspaceId:workspace_id:s userId:user_id:s name:name:s platform:platform:s createdAt:created_at:i lastSeenAt:last_seen_at:i revokedAt:revoked_at:i")},
	{"refreshTokens", "refresh_tokens", cols("id:id:s workspaceId:workspace_id:s deviceId:device_id:s tokenHash:token_hash:s createdAt:created_at:i expiresAt:expires_at:i rotatedAt:rotated_at:i")},
	{"roles", "roles", cols("id:id:s workspaceId:workspace_id:s name:name:s color:color:s position:position:i permissions:permissions:s createdAt:created_at:i")},
	{"memberRoles", "member_roles", cols("workspaceId:workspace_id:s userId:user_id:s roleId:role_id:s")},
	{"invites", "invites", cols("id:id:s workspaceId:workspace_id:s codeHash:code_hash:s roleIds:role_ids:j createdByUserId:created_by_user_id:s createdAt:created_at:i expiresAt:expires_at:i redeemedAt:redeemed_at:i redeemedByUserId:redeemed_by_user_id:s revokedAt:revoked_at:i")},
	{"auditEvents", "audit_events", cols("id:id:s workspaceId:workspace_id:s actorUserId:actor_user_id:s actorDeviceId:actor_device_id:s action:action:s target:target:s metadata:metadata:j at:at:i")},
	{"categories", "categories", cols("id:id:s workspaceId:workspace_id:s name:name:s color:color:s sortOrder:sort_order:i createdAt:created_at:i")},
	{"projects", "projects", cols("id:id:s workspaceId:workspace_id:s name:name:s slug:slug:s description:description:s color:color:s icon:icon:s sortOrder:sort_order:i categoryId:category_id:s createdAt:created_at:i updatedAt:updated_at:i")},
	{"services", "services", cols("id:id:s workspaceId:workspace_id:s projectId:project_id:s name:name:s kind:kind:s driver:driver:s source:source:j plan:plan:j restartPolicy:restart_policy:s autoStart:auto_start:b limits:limits:j port:port:i createdAt:created_at:i updatedAt:updated_at:i")},
	{"deployments", "deployments", cols("id:id:s workspaceId:workspace_id:s serviceId:service_id:s number:number:i trigger:trigger:s sourceRevision:source_revision:j plan:plan:j state:state:s error:error:s createdByUserId:created_by_user_id:s createdAt:created_at:i startedAt:started_at:i finishedAt:finished_at:i")},
	{"envVars", "env_vars", cols("id:id:s workspaceId:workspace_id:s serviceId:service_id:s key:key:s value:value:s secret:secret:b updatedAt:updated_at:i")},
	{"tunnels", "tunnels", cols("id:id:s workspaceId:workspace_id:s serviceId:service_id:s kind:kind:s token:token:s hostname:hostname:s enabled:enabled:b createdAt:created_at:i updatedAt:updated_at:i")},
	{"serviceAutomation", "service_automation", cols("serviceId:service_id:s workspaceId:workspace_id:s gitMode:git_mode:s gitBranch:git_branch:s gitIntervalMinutes:git_interval_minutes:i gitLastCheckedAt:git_last_checked_at:i gitError:git_error:s gitFailures:git_failures:i gitSeenCommit:git_seen_commit:s gitPending:git_pending:j schedule:schedule:j scheduleNextRunAt:schedule_next_run_at:i scheduleLastRunAt:schedule_last_run_at:i scheduleLastResult:schedule_last_result:s webhookId:webhook_id:s webhookSecret:webhook_secret:s webhookLastAt:webhook_last_at:i updatedAt:updated_at:i")},
	{"domains", "domains", cols("id:id:s workspaceId:workspace_id:s serviceId:service_id:s hostname:hostname:s createdAt:created_at:i")},
}

// Row is one row, its fields in the schema's order (as Drizzle gives them).
type Row struct {
	keys   []string
	values map[string]json.RawMessage
}

func (r Row) get(key string) (json.RawMessage, bool) {
	v, ok := r.values[key]
	return v, ok
}

func (r *Row) set(key string, v json.RawMessage) {
	if r.values == nil {
		r.values = map[string]json.RawMessage{}
	}
	if _, ok := r.values[key]; !ok {
		r.keys = append(r.keys, key)
	}
	r.values[key] = v
}

func (r Row) MarshalJSON() ([]byte, error) {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, k := range r.keys {
		if i > 0 {
			b.WriteByte(',')
		}
		name, _ := json.Marshal(k)
		b.Write(name)
		b.WriteByte(':')
		b.Write(r.values[k])
	}
	b.WriteByte('}')
	return b.Bytes(), nil
}

func (r *Row) UnmarshalJSON(raw []byte) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return fmt.Errorf("a row must be an object")
	}
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return err
		}
		var v json.RawMessage
		if err := dec.Decode(&v); err != nil {
			return err
		}
		r.set(tok.(string), v)
	}
	_, err := dec.Token()
	return err
}

// Rows is every backed-up table's rows, by the TypeScript engine's table names.
type Rows map[string][]Row

// MarshalJSON keeps the tables in their order.
func (rs Rows) MarshalJSON() ([]byte, error) {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, t := range tables {
		if i > 0 {
			b.WriteByte(',')
		}
		rows := rs[t.key]
		if rows == nil {
			rows = []Row{}
		}
		name, _ := json.Marshal(t.key)
		list, err := json.Marshal(rows)
		if err != nil {
			return nil, err
		}
		b.Write(name)
		b.WriteByte(':')
		b.Write(list)
	}
	b.WriteByte('}')
	return b.Bytes(), nil
}

// Querier runs SQL (the database, or a transaction).
type Querier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func quoted(name string) string { return `"` + name + `"` }

// Read is every backed-up table's rows, as plain values.
func Read(ctx context.Context, q Querier) (Rows, error) {
	out := Rows{}
	for _, t := range tables {
		names := make([]string, len(t.columns))
		for i, c := range t.columns {
			names[i] = quoted(c.name)
		}
		rows, err := q.QueryContext(ctx, "SELECT "+strings.Join(names, ", ")+" FROM "+quoted(t.name))
		if err != nil {
			return nil, err
		}
		list := []Row{}
		for rows.Next() {
			values := make([]any, len(t.columns))
			ptrs := make([]any, len(t.columns))
			for i := range values {
				ptrs[i] = &values[i]
			}
			if err := rows.Scan(ptrs...); err != nil {
				rows.Close()
				return nil, err
			}
			var row Row
			for i, c := range t.columns {
				row.set(c.key, toJSON(c.kind, values[i]))
			}
			list = append(list, row)
		}
		err = rows.Err()
		rows.Close()
		if err != nil {
			return nil, err
		}
		out[t.key] = list
	}
	return out, nil
}

func toJSON(k kind, v any) json.RawMessage {
	if b, ok := v.([]byte); ok {
		v = string(b)
	}
	if v == nil {
		return json.RawMessage("null")
	}
	switch k {
	case boolean:
		n, _ := asInt(v)
		if n != 0 {
			return json.RawMessage("true")
		}
		return json.RawMessage("false")
	case jsonText:
		if s, ok := v.(string); ok && json.Valid([]byte(s)) {
			var compact bytes.Buffer
			if json.Compact(&compact, []byte(s)) == nil {
				return compact.Bytes()
			}
		}
	}
	raw, _ := json.Marshal(v)
	return raw
}

func asInt(v any) (int64, bool) {
	switch n := v.(type) {
	case int64:
		return n, true
	case float64:
		return int64(n), true
	case string:
		i, err := strconv.ParseInt(n, 10, 64)
		return i, err == nil
	}
	return 0, false
}

// fromJSON is a field's value for SQLite.
func fromJSON(c column, raw json.RawMessage) (any, error) {
	if string(raw) == "null" {
		return nil, nil
	}
	switch c.kind {
	case text:
		var s string
		err := json.Unmarshal(raw, &s)
		return s, err
	case integer:
		var n json.Number
		dec := json.NewDecoder(bytes.NewReader(raw))
		dec.UseNumber()
		if err := dec.Decode(&n); err != nil {
			return nil, err
		}
		if i, err := n.Int64(); err == nil {
			return i, nil
		}
		f, err := n.Float64()
		return int64(f), err
	case boolean:
		var b bool
		if err := json.Unmarshal(raw, &b); err != nil {
			return nil, err
		}
		if b {
			return int64(1), nil
		}
		return int64(0), nil
	default:
		var compact bytes.Buffer
		if err := json.Compact(&compact, raw); err != nil {
			return nil, err
		}
		return compact.String(), nil
	}
}

// Replace replaces every backed-up table's rows (call inside a transaction). A field left out
// takes the column's default, as an insert from the TypeScript engine does.
func Replace(ctx context.Context, q Querier, rows Rows) error {
	for i := len(tables) - 1; i >= 0; i-- {
		if _, err := q.ExecContext(ctx, "DELETE FROM "+quoted(tables[i].name)); err != nil {
			return err
		}
	}
	for _, t := range tables {
		for _, row := range rows[t.key] {
			var names, marks []string
			var args []any
			for _, c := range t.columns {
				raw, ok := row.get(c.key)
				if !ok {
					continue
				}
				v, err := fromJSON(c, raw)
				if err != nil {
					return fmt.Errorf("%s.%s: %w", t.key, c.key, err)
				}
				names, marks, args = append(names, quoted(c.name)), append(marks, "?"), append(args, v)
			}
			if len(names) == 0 {
				continue
			}
			if _, err := q.ExecContext(ctx, "INSERT INTO "+quoted(t.name)+" ("+strings.Join(names, ", ")+") VALUES ("+strings.Join(marks, ", ")+")", args...); err != nil {
				return fmt.Errorf("%s: %w", t.key, err)
			}
		}
	}
	return nil
}
