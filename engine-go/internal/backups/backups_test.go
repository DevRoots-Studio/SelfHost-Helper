package backups

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

func open(t *testing.T) *db.DB {
	t.Helper()
	database, err := db.Open(filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	return database
}

// The column map covers every column of every backed-up table, so nothing is left out of a
// backup when a migration adds one.
func TestTablesMatchTheSchema(t *testing.T) {
	database := open(t)
	for _, tb := range tables {
		rows, err := database.Query(`SELECT name FROM pragma_table_info(?)`, tb.name)
		if err != nil {
			t.Fatal(err)
		}
		var actual, mapped []string
		for rows.Next() {
			var n string
			_ = rows.Scan(&n)
			actual = append(actual, n)
		}
		rows.Close()
		for _, c := range tb.columns {
			mapped = append(mapped, c.name)
		}
		sort.Strings(actual)
		sort.Strings(mapped)
		if !reflect.DeepEqual(actual, mapped) {
			t.Errorf("%s: the database has %v, the map %v", tb.name, actual, mapped)
		}
	}
}

func fill(t *testing.T, database *db.DB, box *secretbox.Box) {
	t.Helper()
	for _, q := range []string{
		`INSERT INTO workspaces (id, name, owner_user_id, settings, created_at) VALUES ('w1', 'Home Lab', 'u1', '{"theme":"dark","n":[1,2]}', 1)`,
		`INSERT INTO users (id, workspace_id, display_name, created_at) VALUES ('u1', 'w1', 'Owner', 2)`,
		`INSERT INTO projects (id, workspace_id, name, slug, sort_order, created_at, updated_at) VALUES ('p1', 'w1', 'Site', 'site', 0, 3, 3)`,
		`INSERT INTO services (id, workspace_id, project_id, name, kind, driver, source, plan, restart_policy, auto_start, limits, port, created_at, updated_at)
		 VALUES ('s1', 'w1', 'p1', 'web', 'app', 'native', '{"type":"folder","path":"/srv/site"}', NULL, 'on-failure', 1, NULL, 3100, 4, 4)`,
		`INSERT INTO env_vars (id, workspace_id, service_id, key, value, secret, updated_at) VALUES ('e1', 'w1', 's1', 'PLAIN', 'visible', 0, 5)`,
		`INSERT INTO env_vars (id, workspace_id, service_id, key, value, secret, updated_at) VALUES ('e2', 'w1', 's1', 'TOKEN', '` + box.Encrypt("hunter2") + `', 1, 5)`,
		`INSERT INTO tunnels (id, workspace_id, service_id, kind, token, hostname, enabled, created_at, updated_at) VALUES ('t1', 'w1', 's1', 'cloudflare', '` + box.Encrypt("tunnel-token") + `', NULL, 0, 6, 6)`,
		`INSERT INTO service_automation (service_id, workspace_id, webhook_id, webhook_secret, updated_at) VALUES ('s1', 'w1', 'hook', '` + box.Encrypt("hook-secret") + `', 7)`,
		// No webhook: a sealed column that's null.
		`INSERT INTO service_automation (service_id, workspace_id, schedule, updated_at) VALUES ('s2', 'w1', '{"kind":"daily","time":"03:00"}', 8)`,
	} {
		if _, err := database.Exec(q); err != nil {
			t.Fatal(q, err)
		}
	}
}

// plain is the rows with their sealed values opened, to compare what they hold.
func plain(t *testing.T, rows Rows, box *secretbox.Box) string {
	t.Helper()
	for _, s := range sealed {
		for i, row := range rows[s.table] {
			raw, ok := row.get(s.column)
			var v string
			if !ok || raw[0] != '"' || json.Unmarshal(raw, &v) != nil || (s.when != nil && !s.when(row)) {
				continue
			}
			opened, err := box.Decrypt(v)
			if err != nil {
				t.Fatal(s.table, err)
			}
			out, _ := json.Marshal("plain:" + opened)
			rows[s.table][i].set(s.column, out)
		}
	}
	raw, _ := json.Marshal(rows)
	return string(raw)
}

func TestPackAndUnpack(t *testing.T) {
	ctx := context.Background()
	key := make([]byte, 32)
	key[0] = 7
	engine, _ := secretbox.New(key)
	source := open(t)
	fill(t, source, engine)
	rows, err := Read(ctx, source)
	if err != nil {
		t.Fatal(err)
	}
	if got := string(must(json.Marshal(rows["services"][0]))); !strings.Contains(got, `"autoStart":true,"limits":null,"port":3100`) ||
		!strings.Contains(got, `"source":{"type":"folder","path":"/srv/site"},"plan":null`) {
		t.Fatal(got)
	}
	want := plain(t, mustRead(t, source), engine)
	data, err := Pack(rows, Manifest{EngineVersion: "go", SchemaVersion: db.SchemaVersion(), CreatedAt: 9, Workspace: Workspace{"w1", "Home Lab"}, Trigger: "manual"}, engine, "pässphrase")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "hunter2") {
		t.Fatal("a secret in the clear")
	}
	if m, err := ReadManifest(data); err != nil || m.Workspace.Name != "Home Lab" || m.Format != Format {
		t.Fatal(m, err)
	}
	if _, _, err := Unpack(data, "wrong passphrase", engine, db.SchemaVersion()); err == nil || err.(*Error).Reason != WrongPassphrase {
		t.Fatal(err)
	}
	if _, _, err := Unpack(data, "pässphrase", engine, db.SchemaVersion()-1); err == nil || err.(*Error).Reason != Newer {
		t.Fatal(err)
	}
	if _, _, err := Unpack([]byte("not gzip"), "x", engine, 1); err == nil || err.(*Error).Reason != NotABackup {
		t.Fatal(err)
	}
	// Restored into another engine, with another key: the same rows, the secrets resealed.
	otherKey := make([]byte, 32)
	otherKey[0] = 9
	other, _ := secretbox.New(otherKey)
	_, restored, err := Unpack(data, "pässphrase", other, db.SchemaVersion())
	if err != nil {
		t.Fatal(err)
	}
	target := open(t)
	if _, err := target.Exec(`INSERT INTO workspaces (id, name, settings, created_at) VALUES ('old', 'Old', '{}', 1)`); err != nil {
		t.Fatal(err)
	}
	tx, _ := target.Begin()
	if err := Replace(ctx, tx, restored); err != nil {
		t.Fatal(err)
	}
	_ = tx.Commit()
	if got := plain(t, mustRead(t, target), other); got != want {
		t.Fatalf("restored\n%s\nwant\n%s", got, want)
	}
}

func mustRead(t *testing.T, database *db.DB) Rows {
	t.Helper()
	rows, err := Read(context.Background(), database)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}

// The TypeScript engine's archive code opens a backup made here, and the other way round.
func TestTheTypeScriptEngineOpensIt(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("no node")
	}
	dir := t.TempDir()
	src := filepath.Join("..", "..", "..", "apps", "daemon", "src")
	archive, err := os.ReadFile(filepath.Join(src, "modules", "backups", "archive.ts"))
	if err != nil {
		t.Skip("the TypeScript engine's sources aren't here")
	}
	box, _ := os.ReadFile(filepath.Join(src, "core", "secrets", "secret-box.ts"))
	_ = os.WriteFile(filepath.Join(dir, "archive.ts"), []byte(strings.ReplaceAll(string(archive), "../../core/secrets/secret-box.js", "./secret-box.ts")), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "secret-box.ts"), box, 0o644)
	_ = os.WriteFile(filepath.Join(dir, "package.json"), []byte(`{"type":"module"}`), 0o644)
	_ = os.WriteFile(filepath.Join(dir, "run.ts"), []byte(`
import fs from "node:fs";
import { pack, unpack } from "./archive.ts";
import { SecretBox } from "./secret-box.ts";
const key = Buffer.alloc(32); key[0] = 7;
const engine = new SecretBox(key);
const [mode, input, output, schema] = process.argv.slice(2);
if (mode === "pack") {
  const rows = JSON.parse(fs.readFileSync(input, "utf8"));
  const bytes = await pack({ rows, engine, passphrase: "pässphrase", manifest: {
    engineVersion: "ts", schemaVersion: Number(schema), createdAt: 1, workspace: { id: "w1", name: "Home Lab" }, trigger: "scheduled" } });
  fs.writeFileSync(output, bytes);
} else {
  const { manifest, rows } = await unpack({ bytes: fs.readFileSync(input), passphrase: "pässphrase", engine, schemaVersion: Number(schema) });
  fs.writeFileSync(output, JSON.stringify({ manifest, rows }));
}
`), 0o644)
	runNode := func(args ...string) {
		t.Helper()
		cmd := exec.Command(node, append([]string{"--experimental-transform-types", "--no-warnings", "run.ts"}, args...)...)
		cmd.Dir = dir
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatal(string(out), err)
		}
	}
	ctx := context.Background()
	key := make([]byte, 32)
	key[0] = 7
	engine, _ := secretbox.New(key)
	source := open(t)
	fill(t, source, engine)
	want := plain(t, mustRead(t, source), engine)
	schema := strconv.Itoa(db.SchemaVersion())

	// Made here, opened there.
	data, _ := Pack(mustRead(t, source), Manifest{EngineVersion: "go", SchemaVersion: db.SchemaVersion(), CreatedAt: 9,
		Workspace: Workspace{"w1", "Home Lab"}, Trigger: "manual"}, engine, "pässphrase")
	_ = os.WriteFile(filepath.Join(dir, "go.bin"), data, 0o644)
	runNode("unpack", filepath.Join(dir, "go.bin"), filepath.Join(dir, "opened.json"), schema)
	var opened struct {
		Manifest Manifest `json:"manifest"`
		Rows     Rows     `json:"rows"`
	}
	if err := json.Unmarshal(must(os.ReadFile(filepath.Join(dir, "opened.json"))), &opened); err != nil {
		t.Fatal(err)
	}
	if opened.Manifest.EngineVersion != "go" || opened.Manifest.Trigger != "manual" {
		t.Fatal(opened.Manifest)
	}
	if got := plain(t, opened.Rows, engine); got != want {
		t.Fatalf("opened by TypeScript\n%s\nwant\n%s", got, want)
	}

	// Made there, opened here.
	_ = os.WriteFile(filepath.Join(dir, "rows.json"), must(json.Marshal(mustRead(t, source))), 0o644)
	runNode("pack", filepath.Join(dir, "rows.json"), filepath.Join(dir, "ts.bin"), schema)
	m, rows, err := Unpack(must(os.ReadFile(filepath.Join(dir, "ts.bin"))), "pässphrase", engine, db.SchemaVersion())
	if err != nil {
		t.Fatal(err)
	}
	if m.EngineVersion != "ts" || m.Trigger != "scheduled" {
		t.Fatal(m)
	}
	target := open(t)
	tx, _ := target.Begin()
	if err := Replace(ctx, tx, rows); err != nil {
		t.Fatal(err)
	}
	_ = tx.Commit()
	if got := plain(t, mustRead(t, target), engine); got != want {
		t.Fatalf("made by TypeScript, restored\n%s\nwant\n%s", got, want)
	}
}
