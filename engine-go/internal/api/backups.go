package api

import (
	"encoding/json"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/backups"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

func backupName(r *Request) (string, error) {
	name := str(r, "name")
	if !backups.Name.MatchString(name) {
		return "", invalid("Not a backup's name")
	}
	return name, nil
}

func (s *Server) backupRoutes() []route {
	b := s.Backups
	manage := perm(contract.BackupsManage)
	return []route{
		{"GET", "/backups", manage, func(r *Request) (any, error) { return b.Get(r.Ctx) }},
		{"PUT", "/backups/settings", manage, func(r *Request) (any, error) {
			var in struct {
				DailyAt *string         `json:"dailyAt"`
				Keep    json.RawMessage `json:"keep"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			_, hasDaily := r.Input["dailyAt"]
			settings := backups.Settings{DailyAt: in.DailyAt}
			if !hasDaily || json.Unmarshal(in.Keep, &settings.Keep) != nil || !settings.Valid() {
				return nil, invalid("dailyAt must be HH:MM or null, and keep 1–365")
			}
			return b.SetSettings(r.Ctx, *r.Caller, settings)
		}},
		{"PUT", "/backups/passphrase", manage, func(r *Request) (any, error) {
			p := str(r, "passphrase")
			if utf16Len(p) < 8 {
				return nil, invalid("Use at least 8 characters")
			}
			if utf16Len(p) > 500 {
				return nil, invalid("passphrase is at most 500 characters")
			}
			return b.SetPassphrase(r.Ctx, *r.Caller, p)
		}},
		{"POST", "/backups", manage, func(r *Request) (any, error) { return b.Create(r.Ctx, r.Caller, "manual") }},
		{"GET", "/backups/{name}", manage, func(r *Request) (any, error) {
			name, err := backupName(r)
			if err != nil {
				return nil, err
			}
			return b.Download(name)
		}},
		{"DELETE", "/backups/{name}", manage, func(r *Request) (any, error) {
			name, err := backupName(r)
			if err != nil {
				return nil, err
			}
			return b.Remove(r.Ctx, *r.Caller, name)
		}},
		{"POST", "/backups/restore", manage, func(r *Request) (any, error) {
			var in struct {
				Name       *string `json:"name"`
				Content    *string `json:"content"`
				Passphrase *string `json:"passphrase"`
			}
			if err := r.Bind(&in); err != nil {
				return nil, err
			}
			name := ""
			if in.Name != nil {
				if name = *in.Name; !backups.Name.MatchString(name) {
					return nil, invalid("Not a backup's name")
				}
			}
			if in.Content != nil && len(*in.Content) > 140_000_000 {
				return nil, invalid("content is too large")
			}
			if in.Passphrase == nil || utf16Len(*in.Passphrase) < 1 || utf16Len(*in.Passphrase) > 500 {
				return nil, invalid("passphrase is required")
			}
			return b.Restore(r.Ctx, *r.Caller, name, in.Content, *in.Passphrase)
		}},
	}
}
