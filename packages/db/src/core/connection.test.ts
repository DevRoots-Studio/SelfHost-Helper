import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "./connection.js";
import { TEST_DIALECTS } from "../testing/dialects.js";

describe.each(TEST_DIALECTS)("migrations (%s)", (_name, open) => {
  it("creates every table", async () => {
    const conn = await open();
    try {
      const tables =
        conn.dialect === "sqlite"
          ? conn.db
              .all<{ name: string }>(sql`select name from sqlite_master where type = 'table'`)
              .map((r) => r.name)
          : // Test Postgres is PGlite, whose execute() resolves to { rows }.
            (
              (await conn.db.execute(
                sql`select table_name from information_schema.tables where table_schema = 'public'`,
              )) as unknown as { rows: { table_name: string }[] }
            ).rows.map((r) => r.table_name);
      expect(tables).toEqual(
        expect.arrayContaining([
          "workspaces",
          "users",
          "devices",
          "refresh_tokens",
          "roles",
          "member_roles",
          "invites",
          "audit_events",
        ]),
      );
    } finally {
      await conn.close();
    }
  });
});

describe("sqlite file database", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("re-opens an existing database without re-running or backing up migrations", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-db-"));
    const file = path.join(dir, "nested", "daemon.sqlite");
    await (await openDatabase({ dialect: "sqlite", file })).close();
    await (await openDatabase({ dialect: "sqlite", file })).close();
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.readdirSync(path.dirname(file)).some((f) => f.includes("pre-migration"))).toBe(false);
  });
});
