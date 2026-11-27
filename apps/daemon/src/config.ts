import os from "node:os";
import path from "node:path";
import { defaultDataDir } from "@selfhost/contracts";
import type { DatabaseConfig } from "@selfhost/db";
import { resolveListenAddress, type ListenAddress } from "./listen-address.js";

export interface DaemonConfig {
  dataDir: string;
  database: DatabaseConfig;
  listen: ListenAddress;
}

/** Nest injection token for the resolved {@link DaemonConfig}. */
export const DAEMON_CONFIG = Symbol("DAEMON_CONFIG");

/**
 * Daemon configuration from the environment:
 * - `SELFHOST_DATA_DIR` — data directory (default: per-user app data, 03-daemon)
 * - `SELFHOST_DATABASE_URL` — `postgres://…` to use Postgres; SQLite in the data dir otherwise (ADR-0007)
 * - `SELFHOST_LISTEN` — see {@link resolveListenAddress}
 */
export function loadDaemonConfig(env: NodeJS.ProcessEnv = process.env): DaemonConfig {
  const dataDir = path.resolve(
    defaultDataDir({ platform: process.platform, env, homedir: os.homedir() }),
  );
  const url = env.SELFHOST_DATABASE_URL;
  if (url && !/^postgres(ql)?:\/\//.test(url)) {
    throw new Error("SELFHOST_DATABASE_URL must be a postgres:// URL (SQLite is the default)");
  }
  return {
    dataDir,
    database: url
      ? { dialect: "pg", url }
      : { dialect: "sqlite", file: path.join(dataDir, "db.sqlite") },
    listen: resolveListenAddress(env.SELFHOST_LISTEN),
  };
}
