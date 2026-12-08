import os from "node:os";
import { supervisorPipePath } from "@selfhost/supervisor-protocol";
import { startSupervisorServer } from "./server/server.js";

/**
 * Run the supervisor until it's stopped: `selfhost-supervisor` under Node (main.ts), or
 * `selfhost supervisor` in the single-file engine.
 */
export function runSupervisor(version: string): void {
  // The engine starts the supervisor and passes its pipe. On Windows that name ends with the
  // user's pipe secret (ADR-0054); without it, a name another account could guess is refused.
  const pipe = process.env.SELFHOST_SUPERVISOR_PIPE;
  if (!pipe && process.platform === "win32") {
    console.error(
      "The supervisor is started by the engine, which passes its pipe in SELFHOST_SUPERVISOR_PIPE.",
    );
    process.exit(1);
  }
  const pipePath =
    pipe ??
    supervisorPipePath({
      platform: process.platform,
      username: os.userInfo().username,
      runtimeDir: process.env.XDG_RUNTIME_DIR ?? os.tmpdir(),
    });

  startSupervisorServer(pipePath, version).then(
    (server) => {
      console.log(`selfhost-supervisor ${version} listening on ${pipePath}`);
      // Being stopped on purpose (service stop, uninstall) takes the apps down gracefully too.
      const shutdown = () => void server.close({ stopApps: true }).then(() => process.exit(0));
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    },
    (error: unknown) => {
      console.error(error);
      process.exit(1);
    },
  );
}
