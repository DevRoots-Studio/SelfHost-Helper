// Package db is the engine's SQLite database (ADR-0007): the same file, schema and migration
// bookkeeping as the TypeScript engine's Drizzle setup, so either engine can open the other's
// data folder.
package db

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	_ "modernc.org/sqlite" // registers the "sqlite" driver
)

//go:embed migrations/*.sql migrations/meta/_journal.json
var migrations embed.FS

// DB wraps the connection. SQLite allows one writer at a time; a single connection keeps
// transactions from failing on lock upgrades instead of waiting (busy_timeout covers other
// programs).
type DB struct{ *sql.DB }

// Open opens (creating if needed) the database file and applies pending migrations, backing the
// file up first when there are any (11-data-and-persistence).
func Open(file string) (*DB, error) {
	params := url.Values{}
	for _, p := range []string{"journal_mode(WAL)", "synchronous(NORMAL)", "busy_timeout(5000)", "foreign_keys(ON)"} {
		params.Add("_pragma", p)
	}
	conn, err := sql.Open("sqlite", file+"?"+params.Encode())
	if err != nil {
		return nil, err
	}
	conn.SetMaxOpenConns(1)
	db := &DB{conn}
	if err := db.Ping(); err != nil {
		_ = conn.Close()
		return nil, err
	}
	if err := db.migrate(file); err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("migrating the database: %w", err)
	}
	return db, nil
}

type journalEntry struct {
	When int64  `json:"when"`
	Tag  string `json:"tag"`
}

type migration struct {
	when       int64
	hash       string
	statements []string
}

func readMigrations() ([]migration, error) {
	raw, err := migrations.ReadFile("migrations/meta/_journal.json")
	if err != nil {
		return nil, err
	}
	var journal struct {
		Entries []journalEntry `json:"entries"`
	}
	if err := json.Unmarshal(raw, &journal); err != nil {
		return nil, err
	}
	out := make([]migration, 0, len(journal.Entries))
	for _, e := range journal.Entries {
		sqlText, err := migrations.ReadFile("migrations/" + e.Tag + ".sql")
		if err != nil {
			return nil, err
		}
		sum := sha256.Sum256(sqlText)
		out = append(out, migration{
			when:       e.When,
			hash:       hex.EncodeToString(sum[:]),
			statements: strings.Split(string(sqlText), "--> statement-breakpoint"),
		})
	}
	return out, nil
}

// migrate does what drizzle-orm's SQLite migrator does: migrations newer than the last applied
// one's journal time run in one transaction, each recorded by its file's hash and time.
func (db *DB) migrate(file string) error {
	all, err := readMigrations()
	if err != nil {
		return err
	}
	if _, err := db.Exec(`CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
			id SERIAL PRIMARY KEY,
			hash text NOT NULL,
			created_at numeric
		)`); err != nil {
		return err
	}
	var last sql.NullInt64
	err = db.QueryRow(`SELECT created_at FROM "__drizzle_migrations" ORDER BY created_at DESC LIMIT 1`).Scan(&last)
	if err != nil && err != sql.ErrNoRows {
		return err
	}
	var pending []migration
	for _, m := range all {
		if !last.Valid || last.Int64 < m.when {
			pending = append(pending, m)
		}
	}
	if len(pending) == 0 {
		return nil
	}
	if last.Valid && file != ":memory:" {
		backup := fmt.Sprintf("%s.pre-migration-%d.bak", file, time.Now().UnixMilli())
		if _, err := db.Exec(`VACUUM INTO ?`, backup); err != nil {
			return fmt.Errorf("backing up before migrating: %w", err)
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, m := range pending {
		for _, stmt := range m.statements {
			if strings.TrimSpace(stmt) == "" {
				continue
			}
			if _, err := tx.Exec(stmt); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(`INSERT INTO "__drizzle_migrations" ("hash", "created_at") VALUES (?, ?)`, m.hash, m.when); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Tx runs fn in a transaction, committed when it returns nil.
func (db *DB) Tx(ctx context.Context, fn func(tx *sql.Tx) error) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	if err := fn(tx); err != nil {
		_ = tx.Rollback()
		return err
	}
	return tx.Commit()
}

// Querier is a connection or a transaction.
type Querier interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

// SchemaVersion is how many migrations this engine ships, as the TypeScript engine counts them
// (a backup made with a newer schema isn't restored).
func SchemaVersion() int {
	list, err := readMigrations()
	if err != nil {
		return 0
	}
	return len(list)
}
