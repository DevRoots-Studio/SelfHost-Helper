package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// CategoryRow is a sidebar group.
type CategoryRow struct {
	ID, WorkspaceID, Name string
	Color                 sql.NullString
	SortOrder             int
	CreatedAt             int64
}

const categoryCols = `id, workspace_id, name, color, sort_order, created_at`

func ListCategories(ctx context.Context, q Querier, workspaceID string) ([]CategoryRow, error) {
	rows, err := q.QueryContext(ctx, `SELECT `+categoryCols+` FROM categories WHERE workspace_id = ? ORDER BY sort_order, created_at`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CategoryRow
	for rows.Next() {
		var c CategoryRow
		if err := rows.Scan(&c.ID, &c.WorkspaceID, &c.Name, &c.Color, &c.SortOrder, &c.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func GetCategory(ctx context.Context, q Querier, workspaceID, id string) (*CategoryRow, error) {
	var c CategoryRow
	err := q.QueryRowContext(ctx, `SELECT `+categoryCols+` FROM categories WHERE workspace_id = ? AND id = ?`, workspaceID, id).
		Scan(&c.ID, &c.WorkspaceID, &c.Name, &c.Color, &c.SortOrder, &c.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &c, err
}

// NextCategoryOrder is the sort order for a group added at the end.
func NextCategoryOrder(ctx context.Context, q Querier, workspaceID string) (int, error) {
	var last sql.NullInt64
	err := q.QueryRowContext(ctx, `SELECT max(sort_order) FROM categories WHERE workspace_id = ?`, workspaceID).Scan(&last)
	if !last.Valid {
		return 0, err
	}
	return int(last.Int64) + 1, err
}

func InsertCategory(ctx context.Context, q Querier, c CategoryRow) error {
	_, err := q.ExecContext(ctx, `INSERT INTO categories (`+categoryCols+`) VALUES (?, ?, ?, ?, ?, ?)`,
		c.ID, c.WorkspaceID, c.Name, c.Color, c.SortOrder, c.CreatedAt)
	return err
}

func UpdateCategory(ctx context.Context, q Querier, c CategoryRow) error {
	_, err := q.ExecContext(ctx, `UPDATE categories SET name = ?, color = ?, sort_order = ? WHERE workspace_id = ? AND id = ?`,
		c.Name, c.Color, c.SortOrder, c.WorkspaceID, c.ID)
	return err
}

// DeleteCategory deletes a group; its apps become ungrouped.
func DeleteCategory(ctx context.Context, q Querier, workspaceID, id string) error {
	if _, err := q.ExecContext(ctx, `UPDATE projects SET category_id = NULL WHERE workspace_id = ? AND category_id = ?`, workspaceID, id); err != nil {
		return err
	}
	_, err := q.ExecContext(ctx, `DELETE FROM categories WHERE workspace_id = ? AND id = ?`, workspaceID, id)
	return err
}

// UpdateProject writes a project's editable fields.
func UpdateProject(ctx context.Context, q Querier, p ProjectRow) error {
	_, err := q.ExecContext(ctx, `UPDATE projects SET name = ?, description = ?, color = ?, icon = ?, category_id = ?, sort_order = ?, updated_at = ?
		WHERE workspace_id = ? AND id = ?`, p.Name, p.Description, p.Color, p.Icon, p.CategoryID, p.SortOrder, p.UpdatedAt, p.WorkspaceID, p.ID)
	return err
}

// DeleteProject deletes the project with its services, their deployments, settings, tunnels
// and automation.
func DeleteProject(ctx context.Context, q Querier, workspaceID, id string) error {
	rows, err := q.QueryContext(ctx, `SELECT id FROM services WHERE workspace_id = ? AND project_id = ?`, workspaceID, id)
	if err != nil {
		return err
	}
	var ids []any
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, s)
	}
	rows.Close()
	if len(ids) > 0 {
		in := "(" + strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",") + ")"
		args := append([]any{workspaceID}, ids...)
		for _, stmt := range []string{
			`DELETE FROM deployments WHERE workspace_id = ? AND service_id IN ` + in,
			`DELETE FROM env_vars WHERE workspace_id = ? AND service_id IN ` + in,
			`DELETE FROM tunnels WHERE workspace_id = ? AND service_id IN ` + in,
			`DELETE FROM service_automation WHERE workspace_id = ? AND service_id IN ` + in,
			`DELETE FROM services WHERE workspace_id = ? AND id IN ` + in,
		} {
			if _, err := q.ExecContext(ctx, stmt, args...); err != nil {
				return err
			}
		}
	}
	_, err = q.ExecContext(ctx, `DELETE FROM projects WHERE workspace_id = ? AND id = ?`, workspaceID, id)
	return err
}
