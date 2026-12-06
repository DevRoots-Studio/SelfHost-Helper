import type { Db, Tables } from "../core/store.js";

/**
 * The tables a workspace backup holds (ADR-0051), in an order where nothing refers to a table
 * that comes later. Left out: `jobs` (transient) and `serviceMetrics` (bulky, rebuilt as apps run).
 */
export const BACKUP_TABLES = [
  "workspaces",
  "users",
  "devices",
  "refreshTokens",
  "roles",
  "memberRoles",
  "invites",
  "auditEvents",
  "categories",
  "projects",
  "services",
  "deployments",
  "envVars",
  "tunnels",
  "serviceAutomation",
  "domains",
] as const satisfies readonly (keyof Tables)[];

export type BackupTable = (typeof BACKUP_TABLES)[number];
export type BackupRows = Record<BackupTable, Record<string, unknown>[]>;

/** Rows per insert: well under SQLite's limit on bound values, whatever the table's width. */
const BATCH = 200;

export function backupQueries(t: Tables) {
  return {
    /** Every backed-up table's rows, as plain values (the same whichever database). */
    async read(db: Db): Promise<BackupRows> {
      const out = {} as BackupRows;
      for (const name of BACKUP_TABLES) {
        out[name] = (await db.select().from(t[name] as never)) as Record<string, unknown>[];
      }
      return out;
    },

    /** Replace every backed-up table's rows with these (call inside a transaction). */
    async replace(db: Db, rows: Partial<BackupRows>): Promise<void> {
      for (const name of [...BACKUP_TABLES].reverse()) await db.delete(t[name] as never);
      for (const name of BACKUP_TABLES) {
        const list = rows[name] ?? [];
        for (let i = 0; i < list.length; i += BATCH) {
          await db.insert(t[name] as never).values(list.slice(i, i + BATCH) as never);
        }
      }
    },
  };
}

export type BackupQueries = ReturnType<typeof backupQueries>;
