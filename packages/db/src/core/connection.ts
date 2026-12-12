import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle as drizzleSqlite, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate as migrateSqlite } from "drizzle-orm/better-sqlite3/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import * as pgSchema from "../schema/pg.js";
import * as sqliteSchema from "../schema/sqlite.js";

/** The migrations ship beside the package, or wherever the single-file engine embeds them. */
let migrationsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../migrations");

/** Read migrations from `root` (with `sqlite/` and `pg/` in it). Call before opening a database. */
export function useMigrationsFrom(root: string): void {
  migrationsRoot = root;
}

/**
 * SQLite's native addon, when the caller loaded it: the single-file engine embeds it and passes it
 * in, since better-sqlite3 otherwise looks for it beside its own files, where the build machine had
 * them.
 */
let sqliteAddon: object | undefined;

/** Open SQLite databases with this loaded `better_sqlite3.node`. Call before opening a database. */
export function useSqliteAddon(addon: object): void {
  sqliteAddon = addon;
}

export const sqliteMigrations = (): string => path.join(migrationsRoot, "sqlite");
export const pgMigrations = (): string => path.join(migrationsRoot, "pg");

export type SqliteDb = BetterSQLite3Database<typeof sqliteSchema>;
/** Any Postgres driver (postgres.js in production, PGlite in tests). */
export type PgDb = PgDatabase<PgQueryResultHKT, typeof pgSchema>;

export type Connection =
  | { dialect: "sqlite"; db: SqliteDb; close(): Promise<void> }
  | { dialect: "pg"; db: PgDb; close(): Promise<void> };

export type DatabaseConfig =
  | { dialect: "sqlite"; /** File path, or ":memory:" for tests. */ file: string }
  | { dialect: "pg"; url: string };

/**
 * The database schema's version: how many migrations ship (the same for SQLite and Postgres,
 * which schema-parity.test.ts keeps in step). Backups record it (ADR-0051).
 */
export function schemaVersion(): number {
  return journalCount(sqliteMigrations());
}

/** Number of migrations in the shipped journal. */
function journalCount(folder: string): number {
  const journal = JSON.parse(
    fs.readFileSync(path.join(folder, "meta", "_journal.json"), "utf8"),
  ) as {
    entries: unknown[];
  };
  return journal.entries.length;
}

/**
 * Back up a SQLite file before applying pending migrations (11-data-and-persistence).
 * Returns the backup path, or undefined when nothing was pending.
 */
async function backupIfMigrationsPending(
  sqlite: Database.Database,
  file: string,
): Promise<string | undefined> {
  const hasTable = sqlite
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get();
  if (!hasTable) return undefined; // fresh database: nothing to protect
  const { applied } = sqlite
    .prepare("select count(*) as applied from __drizzle_migrations")
    .get() as {
    applied: number;
  };
  if (applied >= journalCount(sqliteMigrations())) return undefined;
  const backupPath = `${file}.pre-migration-${Date.now()}.bak`;
  await sqlite.backup(backupPath);
  return backupPath;
}

export async function openDatabase(config: DatabaseConfig): Promise<Connection> {
  if (config.dialect === "sqlite") {
    if (config.file !== ":memory:") fs.mkdirSync(path.dirname(config.file), { recursive: true });
    // better-sqlite3 takes the loaded addon as well as a path (lib/binding.js); its types say string.
    const sqlite = new Database(
      config.file,
      sqliteAddon ? { nativeBinding: sqliteAddon as unknown as string } : undefined,
    );
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("synchronous = NORMAL");
    sqlite.pragma("busy_timeout = 5000");
    sqlite.pragma("foreign_keys = ON");
    if (config.file !== ":memory:") await backupIfMigrationsPending(sqlite, config.file);
    const db = drizzleSqlite(sqlite, { schema: sqliteSchema });
    migrateSqlite(db, { migrationsFolder: sqliteMigrations() });
    return { dialect: "sqlite", db, close: async () => void sqlite.close() };
  }

  const client = postgres(config.url, { max: 10, onnotice: () => {} });
  const db = drizzlePostgres(client, { schema: pgSchema });
  await migratePostgres(db, { migrationsFolder: pgMigrations() });
  return { dialect: "pg", db: db as unknown as PgDb, close: () => client.end() };
}
