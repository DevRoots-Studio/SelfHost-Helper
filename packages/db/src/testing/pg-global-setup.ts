/**
 * Vitest global setup (vitest.config.ts): migrates one Postgres once for the whole run and saves
 * its data folder, so every Postgres test starts from it. Migrating inside the tests made slow CI
 * runners (macOS) hit the hook timeout, even once per test file.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { TestProject } from "vitest/node";
import { pgMigrations } from "../core/connection.js";
import * as pgSchema from "../schema/pg.js";

declare module "vitest" {
  export interface ProvidedContext {
    /** A migrated PGlite data folder (`dumpDataDir`), see dialects.ts. */
    pgSnapshot: string;
  }
}

export default async function setup(project: TestProject): Promise<() => void> {
  const client = new PGlite();
  let dump: Blob;
  try {
    await migrate(drizzle(client, { schema: pgSchema }), { migrationsFolder: pgMigrations() });
    dump = await client.dumpDataDir("none");
  } finally {
    await client.close();
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-db-test-"));
  const file = path.join(dir, "pg-migrated.tar");
  fs.writeFileSync(file, Buffer.from(await dump.arrayBuffer()));
  project.provide("pgSnapshot", file);
  return () => fs.rmSync(dir, { recursive: true, force: true });
}
