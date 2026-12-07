/**
 * Test helpers: fresh, migrated databases for both dialects without any server.
 * Postgres runs in-process via PGlite (real Postgres compiled to WASM).
 */
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { PG_MIGRATIONS, openDatabase, type Connection, type PgDb } from "../core/connection.js";
import * as pgSchema from "../schema/pg.js";

export async function openTestSqlite(): Promise<Connection> {
  return openDatabase({ dialect: "sqlite", file: ":memory:" });
}

/**
 * A migrated Postgres data folder, made once per test file. Running every migration for each
 * test made slow CI runners (macOS) hit the hook timeout; starting from the snapshot skips that.
 */
let migrated: Promise<Blob> | undefined;

function migratedSnapshot(): Promise<Blob> {
  migrated ??= (async () => {
    const client = new PGlite();
    try {
      await migratePglite(drizzlePglite(client, { schema: pgSchema }), {
        migrationsFolder: PG_MIGRATIONS,
      });
      return await client.dumpDataDir("none");
    } finally {
      await client.close();
    }
  })();
  return migrated;
}

export async function openTestPostgres(): Promise<Connection> {
  const client = new PGlite({ loadDataDir: await migratedSnapshot() });
  const db = drizzlePglite(client, { schema: pgSchema });
  return { dialect: "pg", db: db as unknown as PgDb, close: () => client.close() };
}

/** Run a test suite against every supported dialect (ADR-0007). */
export const TEST_DIALECTS = [
  ["sqlite", openTestSqlite],
  ["postgres", openTestPostgres],
] as const;
