import { sql } from "drizzle-orm";
import type { Connection, PgDb } from "./connection.js";
import * as pgSchema from "../schema/pg.js";
import * as sqliteSchema from "../schema/sqlite.js";

/**
 * The query surface repositories are written against: the Postgres-typed Drizzle builder.
 * Drizzle's SQLite and Postgres builders share this surface for our schema, and
 * schema-parity.test.ts guarantees the tables are structurally identical, so every repository
 * is written once and tested against both dialects (ADR-0007).
 */
export type Db = PgDb;
export type Tables = typeof pgSchema;

/** Serialises async work; used for SQLite, whose single connection can't interleave transactions. */
class Mutex {
  #tail: Promise<unknown> = Promise.resolve();
  lock<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(fn);
    this.#tail = result.catch(() => undefined);
    return result;
  }
}

export interface Store {
  readonly dialect: Connection["dialect"];
  readonly t: Tables;
  /** Run queries outside a transaction. */
  run<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  /** Run queries atomically; rolls back if `fn` throws. Do not nest `run`/`tx` inside `fn`. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createStore(conn: Connection): Store {
  if (conn.dialect === "pg") {
    const db = conn.db;
    return {
      dialect: "pg",
      t: pgSchema,
      run: (fn) => fn(db),
      tx: (fn) => db.transaction((tx) => fn(tx as unknown as Db)),
      close: () => conn.close(),
    };
  }

  // SQLite: one connection, so every operation is serialised. A transaction therefore never
  // absorbs unrelated statements, and better-sqlite3's synchronous queries cost nothing extra.
  const sqliteDb = conn.db;
  const db = sqliteDb as unknown as Db;
  const mutex = new Mutex();
  return {
    dialect: "sqlite",
    t: sqliteSchema as unknown as Tables,
    run: (fn) => mutex.lock(() => fn(db)),
    tx: (fn) =>
      mutex.lock(async () => {
        sqliteDb.run(sql`begin immediate`);
        try {
          const result = await fn(db);
          sqliteDb.run(sql`commit`);
          return result;
        } catch (error) {
          sqliteDb.run(sql`rollback`);
          throw error;
        }
      }),
    close: () => mutex.lock(() => conn.close()),
  };
}
