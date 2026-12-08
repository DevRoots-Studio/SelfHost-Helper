import os from "node:os";
import path from "node:path";
import { defaultDataDir } from "@selfhost/contracts";
import { localPipeSecret } from "@selfhost/client-sdk/node";
import { supervisorPipePath } from "@selfhost/supervisor-protocol";
import type { DatabaseConfig } from "@selfhost/db";
import { resolveListenAddress, type ListenAddress } from "./listen-address.js";

/** A program to run with extra arguments: the single-file engine running itself (`selfhost`). */
export interface SelfLaunch {
  command: string;
  args: readonly string[];
}

export interface DaemonConfig {
  /** The engine's version; under Node it's read from the daemon's package.json. */
  version?: string;
  /**
   * Set by the single-file engine: how to run itself (with `supervisor` or `static-server`
   * added). Under Node, the supervisor and the static file server are its scripts run by this
   * Node, which is also the Node apps fall back to offline.
   */
  selfLaunch?: SelfLaunch;
  dataDir: string;
  database: DatabaseConfig;
  listen: ListenAddress;
  /** Pipe/socket of selfhost-supervisor, which owns native app processes (ADR-0013). */
  supervisorPipe: string;
  /** Remote access forced on at this address (headless servers); otherwise the owner decides. */
  remoteListen?: { host: string; port: number };
  /** Where the secrets key lives: the OS keychain when there is one (default), or always a file. */
  secretStore?: "auto" | "file";
  /** Check host tools in the background at startup (default true; tests turn it off). */
  probeToolsAtStart?: boolean;
  /** Host ports handed to apps (default 41000–41999); tests give each engine its own block. */
  appPorts?: { first: number; last: number };
  /** Shut down after restoring a backup, so the next start runs on it (default true; tests off). */
  exitAfterRestore?: boolean;
}

/** Nest injection token for the resolved {@link DaemonConfig}. */
export const DAEMON_CONFIG = Symbol("DAEMON_CONFIG");

/**
 * Daemon configuration from the environment:
 * - `SELFHOST_DATA_DIR` — data directory (default: per-user app data, 03-daemon)
 * - `SELFHOST_DATABASE_URL` — `postgres://…` to use Postgres; SQLite in the data dir otherwise (ADR-0007)
 * - `SELFHOST_LISTEN` — see {@link resolveListenAddress}
 * - `SELFHOST_SUPERVISOR_PIPE` — supervisor pipe/socket (default: per user)
 * - `SELFHOST_SECRET_KEY` — the secrets key (base64, 32 bytes), for servers that manage it themselves
 * - `SELFHOST_SECRET_STORE` — `file` to keep the secrets key in the data dir instead of the keychain
 * - `SELFHOST_REMOTE_LISTEN` — `port` or `host:port` to always serve remote access (HTTPS, ADR-0010)
 */
export function loadDaemonConfig(env: NodeJS.ProcessEnv = process.env): DaemonConfig {
  const dataDir = path.resolve(
    defaultDataDir({ platform: process.platform, env, homedir: os.homedir() }),
  );
  const url = env.SELFHOST_DATABASE_URL;
  if (url && !/^postgres(ql)?:\/\//.test(url)) {
    throw new Error("SELFHOST_DATABASE_URL must be a postgres:// URL (SQLite is the default)");
  }
  const remoteListen = parseRemoteListen(env.SELFHOST_REMOTE_LISTEN);
  return {
    ...(remoteListen && { remoteListen }),
    ...(env.SELFHOST_SECRET_STORE === "file" && { secretStore: "file" as const }),
    dataDir,
    database: url
      ? { dialect: "pg", url }
      : { dialect: "sqlite", file: path.join(dataDir, "db.sqlite") },
    listen: resolveListenAddress(env.SELFHOST_LISTEN),
    supervisorPipe:
      env.SELFHOST_SUPERVISOR_PIPE ??
      supervisorPipePath({
        platform: process.platform,
        username: os.userInfo().username,
        runtimeDir: env.XDG_RUNTIME_DIR ?? os.tmpdir(),
        secret: localPipeSecret(),
      }),
  };
}

/** `7443`, `0.0.0.0:7443` or `[::]:7443`; undefined when unset. */
export function parseRemoteListen(
  value: string | undefined,
): { host: string; port: number } | undefined {
  if (!value) return undefined;
  const match = /^(?:\[?([^\]]*?)\]?:)?(\d{1,5})$/.exec(value.trim());
  const port = Number(match?.[2]);
  if (!match || port < 1 || port > 65535) {
    throw new Error("SELFHOST_REMOTE_LISTEN must be a port or host:port, e.g. 0.0.0.0:7443");
  }
  return { host: match[1] || "0.0.0.0", port };
}
