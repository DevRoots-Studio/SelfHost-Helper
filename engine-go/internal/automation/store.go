package automation

import (
	"context"
	"database/sql"
	"encoding/json"
	"sort"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
)

// Row is a service's automation settings and state (service_automation).
type Row struct {
	ServiceID, WorkspaceID string
	GitMode                string // off | deploy | notify
	GitBranch              *string
	GitIntervalMinutes     int
	GitLastCheckedAt       *int64
	GitError               *string
	GitFailures            int
	GitSeenCommit          *string
	GitPending             *Pending
	Schedule               *Schedule
	ScheduleNextRunAt      *int64
	ScheduleLastRunAt      *int64
	ScheduleLastResult     *string
	WebhookID              *string
	WebhookSecret          *string // sealed
	WebhookLastAt          *int64
	UpdatedAt              int64
}

func defaultRow(workspaceID, serviceID string, at int64) Row {
	return Row{ServiceID: serviceID, WorkspaceID: workspaceID, GitMode: "off", GitIntervalMinutes: 5, UpdatedAt: at}
}

const rowCols = `service_id, workspace_id, git_mode, git_branch, git_interval_minutes, git_last_checked_at, git_error,
	git_failures, git_seen_commit, git_pending, schedule, schedule_next_run_at, schedule_last_run_at, schedule_last_result,
	webhook_id, webhook_secret, webhook_last_at, updated_at`

func scanRows(rows *sql.Rows, err error) ([]Row, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		var branch, gitErr, seen, pending, schedule, result, hookID, hookSecret sql.NullString
		var checked, next, last, hookAt sql.NullInt64
		if err := rows.Scan(&r.ServiceID, &r.WorkspaceID, &r.GitMode, &branch, &r.GitIntervalMinutes, &checked, &gitErr,
			&r.GitFailures, &seen, &pending, &schedule, &next, &last, &result, &hookID, &hookSecret, &hookAt, &r.UpdatedAt); err != nil {
			return nil, err
		}
		r.GitBranch, r.GitError, r.GitSeenCommit = str(branch), str(gitErr), str(seen)
		r.ScheduleLastResult, r.WebhookID, r.WebhookSecret = str(result), str(hookID), str(hookSecret)
		r.GitLastCheckedAt, r.ScheduleNextRunAt, r.ScheduleLastRunAt, r.WebhookLastAt = num(checked), num(next), num(last), num(hookAt)
		if pending.Valid && pending.String != "null" {
			r.GitPending = &Pending{}
			_ = json.Unmarshal([]byte(pending.String), r.GitPending)
		}
		if schedule.Valid && schedule.String != "null" {
			r.Schedule = &Schedule{}
			_ = json.Unmarshal([]byte(schedule.String), r.Schedule)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func str(s sql.NullString) *string {
	if !s.Valid {
		return nil
	}
	return &s.String
}

func num(n sql.NullInt64) *int64 {
	if !n.Valid {
		return nil
	}
	return &n.Int64
}

// getRow is a service's row, or the defaults when nothing was turned on yet.
func getRow(ctx context.Context, q db.Querier, workspaceID, serviceID string, now int64) (Row, error) {
	rows, err := scanRows(q.QueryContext(ctx, `SELECT `+rowCols+` FROM service_automation WHERE workspace_id = ? AND service_id = ?`, workspaceID, serviceID))
	if err != nil || len(rows) == 0 {
		return defaultRow(workspaceID, serviceID, now), err
	}
	return rows[0], nil
}

// listActive is the services with push-to-deploy or a schedule on.
func listActive(ctx context.Context, q db.Querier, workspaceID string) ([]Row, error) {
	return scanRows(q.QueryContext(ctx, `SELECT `+rowCols+` FROM service_automation
		WHERE workspace_id = ? AND (git_mode != 'off' OR schedule IS NOT NULL)`, workspaceID))
}

func byWebhook(ctx context.Context, q db.Querier, webhookID string) (*Row, error) {
	rows, err := scanRows(q.QueryContext(ctx, `SELECT `+rowCols+` FROM service_automation WHERE webhook_id = ?`, webhookID))
	if err != nil || len(rows) == 0 {
		return nil, err
	}
	return &rows[0], nil
}

// Patch is columns to change, by name; a nil value clears the column.
type Patch map[string]any

func jsonValue(v any) any {
	raw, _ := json.Marshal(v)
	return string(raw)
}

// save changes a service's row, creating it with the defaults first.
func save(ctx context.Context, q db.Querier, workspaceID, serviceID string, now int64, patch Patch) error {
	d := defaultRow(workspaceID, serviceID, now)
	values := map[string]any{
		"service_id": d.ServiceID, "workspace_id": d.WorkspaceID, "git_mode": d.GitMode, "git_branch": nil,
		"git_interval_minutes": d.GitIntervalMinutes, "git_last_checked_at": nil, "git_error": nil, "git_failures": 0,
		"git_seen_commit": nil, "git_pending": nil, "schedule": nil, "schedule_next_run_at": nil, "schedule_last_run_at": nil,
		"schedule_last_result": nil, "webhook_id": nil, "webhook_secret": nil, "webhook_last_at": nil, "updated_at": now,
	}
	patch["updated_at"] = now
	names := make([]string, 0, len(patch))
	for k, v := range patch {
		switch x := v.(type) {
		case *Pending:
			if x == nil {
				v = nil
			} else {
				v = jsonValue(x)
			}
		case *Schedule:
			if x == nil {
				v = nil
			} else {
				v = jsonValue(x)
			}
		}
		patch[k] = v
		values[k] = v
		names = append(names, k)
	}
	sort.Strings(names)
	cols := strings.Split(strings.Join(strings.Fields(rowCols), ""), ",")
	args := make([]any, 0, len(cols)+len(names))
	for _, c := range cols {
		args = append(args, values[c])
	}
	sets := make([]string, len(names))
	for i, n := range names {
		sets[i] = n + " = ?"
		args = append(args, patch[n])
	}
	_, err := q.ExecContext(ctx, `INSERT INTO service_automation (`+rowCols+`) VALUES (`+strings.TrimSuffix(strings.Repeat("?, ", len(cols)), ", ")+`)
		ON CONFLICT (service_id) DO UPDATE SET `+strings.Join(sets, ", "), args...)
	return err
}
