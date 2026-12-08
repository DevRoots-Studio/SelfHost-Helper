import { createRequire } from "node:module";
import type { DaemonConfig } from "./config.js";

/** The engine's version: the single-file engine's own, else the daemon's package.json's. */
export function engineVersion(config: Pick<DaemonConfig, "version">): string {
  if (config.version) return config.version;
  const pkg = createRequire(import.meta.url)("../../package.json") as { version: string };
  return pkg.version;
}
