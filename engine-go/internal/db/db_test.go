package db

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"
)

// The migrations are a copy of packages/db/migrations/sqlite (go:embed can't reach outside the
// module): both engines must apply the very same files.
func TestMigrationsMatchTheSharedOnes(t *testing.T) {
	shared := filepath.Join("..", "..", "..", "packages", "db", "migrations", "sqlite")
	err := filepath.WalkDir(shared, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(shared, path)
		if filepath.Ext(rel) != ".sql" && filepath.Base(rel) != "_journal.json" {
			return nil
		}
		want, _ := os.ReadFile(path)
		got, err := migrations.ReadFile("migrations/" + filepath.ToSlash(rel))
		if err != nil {
			t.Errorf("%s is missing here: copy packages/db/migrations/sqlite into internal/db/migrations", rel)
			return nil
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%s differs from the shared migration", rel)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestOpenMigratesOnceAndBacksUpBeforeLaterMigrations(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "db with space.sqlite")
	db, err := Open(file)
	if err != nil {
		t.Fatal(err)
	}
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM "__drizzle_migrations"`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	all, _ := readMigrations()
	if n != len(all) {
		t.Fatalf("applied %d of %d", n, len(all))
	}
	// Pretend the newest migration is pending: it runs again after a backup.
	if _, err := db.Exec(`DELETE FROM "__drizzle_migrations" WHERE created_at = (SELECT max(created_at) FROM "__drizzle_migrations")`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`DROP TABLE domains`); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()
	db, err = Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ws, err := GetWorkspace(context.Background(), db)
	if err != nil || ws != nil {
		t.Fatalf("workspace %v %v", ws, err)
	}
	backups, _ := filepath.Glob(file + ".pre-migration-*.bak")
	if len(backups) != 1 {
		t.Fatalf("backups: %v", backups)
	}
}
