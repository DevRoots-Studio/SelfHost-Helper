/**
 * Test helpers: fresh, migrated databases for both dialects without any server.
 * Postgres runs in-process via PGlite (real Postgres compiled to WASM).
 */
import fs from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { inject } from "vitest";
import { openDatabase, type Connection, type PgDb } from "../core/connection.js";
import * as pgSchema from "../schema/pg.js";

export async function openTestSqlite(): Promise<Connection> {
  return openDatabase({ dialect: "sqlite", file: ":memory:" });
}

/** The migrated data folder the global setup made (pg-global-setup.ts), read once per file. */
let migrated: Blob | undefined;

function migratedSnapshot(): Blob {
  migrated ??= new Blob([fs.readFileSync(inject("pgSnapshot"))]);
  return migrated;
}

export async function openTestPostgres(): Promise<Connection> {
  const client = new PGlite({ loadDataDir: migratedSnapshot() });
  const db = drizzlePglite(client, { schema: pgSchema });
  return { dialect: "pg", db: db as unknown as PgDb, close: () => client.close() };
}

/** Run a test suite against every supported dialect (ADR-0007). */
export const TEST_DIALECTS = [
  ["sqlite", openTestSqlite],
  ["postgres", openTestPostgres],
] as const;
