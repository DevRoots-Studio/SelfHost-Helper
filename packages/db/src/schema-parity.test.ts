import { getTableConfig as pgConfig, type PgTable } from "drizzle-orm/pg-core";
import { getTableConfig as sqliteConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import * as pg from "./pg/schema.js";
import * as sqlite from "./sqlite/schema.js";

interface Shape {
  columns: Record<string, { notNull: boolean; primary: boolean; hasDefault: boolean }>;
  primaryKeys: string[][];
  indexes: Record<string, { unique: boolean }>;
}

function shapeOf(config: ReturnType<typeof pgConfig> | ReturnType<typeof sqliteConfig>): Shape {
  return {
    columns: Object.fromEntries(
      config.columns.map((c) => [
        c.name,
        { notNull: c.notNull, primary: c.primary, hasDefault: c.hasDefault },
      ]),
    ),
    primaryKeys: config.primaryKeys.map((pk) => pk.columns.map((c) => c.name)),
    indexes: Object.fromEntries(
      config.indexes.map((i) => [i.config.name, { unique: i.config.unique ?? false }]),
    ),
  };
}

const sqliteTables = Object.fromEntries(
  Object.values(sqlite).map((t) => {
    const config = sqliteConfig(t as SQLiteTable);
    return [config.name, shapeOf(config)];
  }),
);
const pgTables = Object.fromEntries(
  Object.values(pg).map((t) => {
    const config = pgConfig(t as PgTable);
    return [config.name, shapeOf(config)];
  }),
);

describe("schema parity (ADR-0007)", () => {
  it("defines the same tables in both dialects", () => {
    expect(Object.keys(pgTables).sort()).toEqual(Object.keys(sqliteTables).sort());
  });

  it.each(Object.keys(sqliteTables))("table %s has identical structure", (name) => {
    expect(pgTables[name]).toEqual(sqliteTables[name]);
  });

  it("scopes every tenant table by workspace_id (ADR-0004)", () => {
    for (const [name, shape] of Object.entries(sqliteTables)) {
      if (name === "workspaces") continue;
      expect(shape.columns.workspace_id?.notNull, `${name}.workspace_id`).toBe(true);
    }
  });
});
