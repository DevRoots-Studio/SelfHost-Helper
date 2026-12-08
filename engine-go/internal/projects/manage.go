package projects

import (
	"context"
	"database/sql"
	"os"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
)

// Optional is a field a patch may set: absent, null, or a value.
type Optional[T any] struct {
	Set   bool
	Null  bool
	Value T
}

func (o Optional[T]) apply(n *sql.NullString, conv func(T) string) {
	if !o.Set {
		return
	}
	if o.Null {
		*n = sql.NullString{}
		return
	}
	*n = sql.NullString{String: conv(o.Value), Valid: true}
}

func (s *Service) changed(c Caller, kind, idKey, id, change string) {
	if s.Events != nil {
		s.Events.Emit(kind, c.WorkspaceID, map[string]any{idKey: id, "change": change})
	}
}

func (s *Service) audit(ctx context.Context, q db.Querier, c Caller, action, target string, meta map[string]any) error {
	return db.AppendAudit(ctx, q, db.Audit{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ActorUserID: c.UserID,
		ActorDevID: c.DeviceID, Action: action, Target: target, Metadata: meta, At: nowMs()})
}

func toCategory(r db.CategoryRow) contract.Category {
	return contract.Category{ID: r.ID, Name: r.Name, Color: str(r.Color), SortOrder: r.SortOrder, CreatedAt: r.CreatedAt}
}

// --- sidebar groups ---------------------------------------------------------------------

func (s *Service) ListCategories(ctx context.Context, c Caller) ([]contract.Category, error) {
	rows, err := db.ListCategories(ctx, s.DB, c.WorkspaceID)
	if err != nil {
		return nil, err
	}
	out := []contract.Category{}
	for _, r := range rows {
		out = append(out, toCategory(r))
	}
	return out, nil
}

func (s *Service) CreateCategory(ctx context.Context, c Caller, name string, color *string) (contract.Category, error) {
	row := db.CategoryRow{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, Name: name, CreatedAt: nowMs()}
	if color != nil {
		row.Color = sql.NullString{String: *color, Valid: true}
	}
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		n, err := db.NextCategoryOrder(ctx, tx, c.WorkspaceID)
		if err != nil {
			return err
		}
		row.SortOrder = n
		if err := db.InsertCategory(ctx, tx, row); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "category.created", row.ID, map[string]any{"name": name})
	})
	if err != nil {
		return contract.Category{}, err
	}
	s.changed(c, "category.changed", "categoryId", row.ID, "created")
	return toCategory(row), nil
}

// CategoryPatch is categories.update's input.
type CategoryPatch struct {
	ID        string
	Name      Optional[string]
	Color     Optional[string]
	SortOrder Optional[int]
}

func (s *Service) UpdateCategory(ctx context.Context, c Caller, in CategoryPatch) (contract.Category, error) {
	var row *db.CategoryRow
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		var err error
		row, err = db.GetCategory(ctx, tx, c.WorkspaceID, in.ID)
		if err != nil {
			return err
		}
		if row == nil {
			return notFound("Group")
		}
		changes := []string{}
		if in.Name.Set {
			row.Name = in.Name.Value
			changes = append(changes, "name")
		}
		if in.Color.Set {
			in.Color.apply(&row.Color, func(v string) string { return v })
			changes = append(changes, "color")
		}
		if in.SortOrder.Set {
			row.SortOrder = in.SortOrder.Value
			changes = append(changes, "sortOrder")
		}
		if err := db.UpdateCategory(ctx, tx, *row); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "category.updated", in.ID, map[string]any{"changes": changes})
	})
	if err != nil {
		return contract.Category{}, err
	}
	s.changed(c, "category.changed", "categoryId", in.ID, "updated")
	return toCategory(*row), nil
}

func (s *Service) DeleteCategory(ctx context.Context, c Caller, id string) (map[string]string, error) {
	var ungrouped []string
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		row, err := db.GetCategory(ctx, tx, c.WorkspaceID, id)
		if err != nil {
			return err
		}
		if row == nil {
			return notFound("Group")
		}
		projects, err := db.ListProjects(ctx, tx, c.WorkspaceID)
		if err != nil {
			return err
		}
		for _, p := range projects {
			if p.CategoryID.Valid && p.CategoryID.String == id {
				ungrouped = append(ungrouped, p.ID)
			}
		}
		if err := db.DeleteCategory(ctx, tx, c.WorkspaceID, id); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "category.deleted", id, map[string]any{"name": row.Name})
	})
	if err != nil {
		return nil, err
	}
	s.changed(c, "category.changed", "categoryId", id, "removed")
	for _, p := range ungrouped {
		s.changed(c, "project.changed", "projectId", p, "updated")
	}
	return map[string]string{"id": id}, nil
}

// --- projects ---------------------------------------------------------------------------

// ProjectPatch is projects.update's input.
type ProjectPatch struct {
	ID          string
	Name        Optional[string]
	Description Optional[string]
	Color       Optional[string]
	Icon        Optional[string]
	CategoryID  Optional[string]
}

func (s *Service) Update(ctx context.Context, c Caller, in ProjectPatch) (contract.Project, error) {
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		p, err := db.GetProject(ctx, tx, c.WorkspaceID, in.ID)
		if err != nil {
			return err
		}
		if p == nil {
			return notFound("Project")
		}
		logged := map[string]any{}
		if in.Name.Set {
			p.Name = in.Name.Value
			logged["name"] = in.Name.Value
		}
		same := func(v string) string { return v }
		if in.Color.Set {
			in.Color.apply(&p.Color, same)
			logged["color"] = nullable(in.Color)
		}
		if in.Icon.Set {
			in.Icon.apply(&p.Icon, same)
			logged["icon"] = nullable(in.Icon)
		}
		if in.CategoryID.Set {
			if !in.CategoryID.Null {
				cat, err := db.GetCategory(ctx, tx, c.WorkspaceID, in.CategoryID.Value)
				if err != nil {
					return err
				}
				if cat == nil {
					return notFound("Group")
				}
			}
			in.CategoryID.apply(&p.CategoryID, same)
			logged["categoryId"] = nullable(in.CategoryID)
		}
		if in.Description.Set {
			// Blank notes clear them; trailing whitespace is dropped.
			d := in.Description
			if d.Null || strings.TrimSpace(d.Value) == "" {
				d = Optional[string]{Set: true, Null: true}
			} else {
				d.Value = strings.TrimRightFunc(d.Value, isSpace)
			}
			d.apply(&p.Description, same)
			// Notes can be long and personal: the log says they changed, not what they say.
			logged["notes"] = "changed"
		}
		p.UpdatedAt = nowMs()
		if err := db.UpdateProject(ctx, tx, *p); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "project.updated", p.ID, logged)
	})
	if err != nil {
		return contract.Project{}, err
	}
	s.changed(c, "project.changed", "projectId", in.ID, "updated")
	return s.Get(ctx, c, in.ID)
}

func nullable(o Optional[string]) any {
	if o.Null {
		return nil
	}
	return o.Value
}

func isSpace(r rune) bool {
	return r == ' ' || r == '\t' || r == '\n' || r == '\r' || r == '\v' || r == '\f' || r == 0xa0 || r == 0xfeff ||
		r == 0x1680 || (r >= 0x2000 && r <= 0x200a) || r == 0x2028 || r == 0x2029 || r == 0x202f || r == 0x205f || r == 0x3000
}

// Delete stops the project's services and deletes it with their history, settings and logs.
func (s *Service) Delete(ctx context.Context, c Caller, id string) (map[string]string, error) {
	p, err := db.GetProject(ctx, s.DB, c.WorkspaceID, id)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, notFound("Project")
	}
	services, err := db.ListServices(ctx, s.DB, c.WorkspaceID, id)
	if err != nil {
		return nil, err
	}
	for i := range services {
		_ = s.Runner.Stop(&services[i])
	}
	err = s.DB.Tx(ctx, func(tx *sql.Tx) error {
		if err := db.DeleteProject(ctx, tx, c.WorkspaceID, id); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "project.deleted", id, map[string]any{"name": p.Name})
	})
	if err != nil {
		return nil, err
	}
	for _, svc := range services {
		_ = os.RemoveAll(s.Runner.LogDir(svc.ID))
	}
	s.changed(c, "project.changed", "projectId", id, "removed")
	return map[string]string{"id": id}, nil
}

// --- settings ---------------------------------------------------------------------------

func (s *Service) toEnv(c Caller, rows []db.EnvRow) ([]contract.EnvVar, error) {
	canRead := c.Permissions&contract.SecretsRead == contract.SecretsRead
	out := []contract.EnvVar{}
	for _, r := range rows {
		v := contract.EnvVar{Key: r.Key, Secret: r.Secret}
		switch {
		case !r.Secret:
			value := r.Value
			v.Value = &value
		case canRead:
			value, err := s.Secrets.Decrypt(r.Value)
			if err != nil {
				return nil, err
			}
			v.Value = &value
		}
		out = append(out, v)
	}
	return out, nil
}

func (s *Service) Env(ctx context.Context, c Caller, serviceID string) ([]contract.EnvVar, error) {
	if _, err := s.service(ctx, c, serviceID); err != nil {
		return nil, err
	}
	rows, err := db.ListEnv(ctx, s.DB, c.WorkspaceID, serviceID)
	if err != nil {
		return nil, err
	}
	return s.toEnv(c, rows)
}

// SetEnv replaces all settings; they apply on the next deployment. A secret sent as null
// keeps its stored value.
func (s *Service) SetEnv(ctx context.Context, c Caller, serviceID string, vars []contract.EnvInput) ([]contract.EnvVar, error) {
	if _, err := s.service(ctx, c, serviceID); err != nil {
		return nil, err
	}
	existing, err := db.ListEnv(ctx, s.DB, c.WorkspaceID, serviceID)
	if err != nil {
		return nil, err
	}
	at := nowMs()
	rows := make([]db.EnvRow, 0, len(vars))
	keys := make([]string, 0, len(vars))
	for _, v := range vars {
		var value string
		if v.Value == nil {
			kept := ""
			found := false
			for _, e := range existing {
				if e.Key == v.Key && e.Secret {
					kept, found = e.Value, true
				}
			}
			if !found || !v.Secret {
				return nil, &Error{Code: "BAD_REQUEST", Message: "Enter a value for " + v.Key}
			}
			value = kept
		} else if v.Secret {
			value = s.Secrets.Encrypt(*v.Value)
		} else {
			value = *v.Value
		}
		rows = append(rows, db.EnvRow{ID: ids.UUIDv7(), WorkspaceID: c.WorkspaceID, ServiceID: serviceID,
			Key: v.Key, Value: value, Secret: v.Secret, UpdatedAt: at})
		keys = append(keys, v.Key)
	}
	err = s.DB.Tx(ctx, func(tx *sql.Tx) error {
		if err := db.ReplaceEnv(ctx, tx, c.WorkspaceID, serviceID, rows); err != nil {
			return err
		}
		return s.audit(ctx, tx, c, "service.settings_changed", serviceID, map[string]any{"keys": keys})
	})
	if err != nil {
		return nil, err
	}
	return s.toEnv(c, rows)
}
