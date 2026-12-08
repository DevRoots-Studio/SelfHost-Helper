package projects

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/logs"
)

// LogRetention is how long apps' logs are kept (ADR-0028); whichever limit is reached first
// deletes the oldest logs.
type LogRetention struct {
	MaxAgeDays int `json:"maxAgeDays"`
	MaxSizeMb  int `json:"maxSizeMb"`
}

// DefaultLogRetention is contracts' DEFAULT_LOG_RETENTION.
var DefaultLogRetention = LogRetention{MaxAgeDays: 7, MaxSizeMb: 512}

// Valid reports whether the retention is within the contract's bounds.
func (r LogRetention) Valid() bool {
	return r.MaxAgeDays >= 1 && r.MaxAgeDays <= 3650 && r.MaxSizeMb >= 16 && r.MaxSizeMb <= 1_048_576
}

// Retention is the workspace's log retention, or the default.
func (s *Service) Retention(ctx context.Context) (LogRetention, error) {
	_, settings, err := db.WorkspaceSettings(ctx, s.DB)
	if err != nil {
		return LogRetention{}, err
	}
	var saved LogRetention
	if raw, ok := settings["logRetention"]; ok && json.Unmarshal(raw, &saved) == nil && saved.Valid() {
		return saved, nil
	}
	return DefaultLogRetention, nil
}

// SetRetention saves the log retention; the sweep applies it.
func (s *Service) SetRetention(ctx context.Context, next LogRetention) (LogRetention, error) {
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		id, settings, err := db.WorkspaceSettings(ctx, tx)
		if err != nil {
			return err
		}
		if id == "" {
			return notFound("Workspace")
		}
		raw, _ := json.Marshal(next)
		settings["logRetention"] = raw
		return db.SetWorkspaceSettings(ctx, tx, id, settings)
	})
	if err != nil {
		return LogRetention{}, err
	}
	go s.SweepLogs(context.Background(), time.Now()) // apply the new limits now
	return next, nil
}

// SweepLogs applies the retention to every app's logs; returns how many segments it deleted.
func (s *Service) SweepLogs(ctx context.Context, now time.Time) int {
	policy, err := s.Retention(ctx)
	if err != nil {
		return 0
	}
	entries, err := os.ReadDir(s.Runner.LogsDir)
	if err != nil {
		return 0
	}
	removed := 0
	for _, e := range entries {
		if e.IsDir() {
			removed += logs.Prune(filepath.Join(s.Runner.LogsDir, e.Name()),
				time.Duration(policy.MaxAgeDays)*24*time.Hour, int64(policy.MaxSizeMb)*1024*1024, now)
		}
	}
	return removed
}
