/**
 * The single-file engine, `selfhost` (ADR-0059). Bun compiles this into one executable
 * (scripts/compile.mjs) holding the daemon, the supervisor, the static file server and the CLI:
 *
 *   selfhost serve                  the engine
 *   selfhost supervisor             the supervisor, started by the engine (ADR-0013)
 *   selfhost static-server <root>   a static site's server, started by the supervisor
 *   selfhost status | pair | tools  the command line (ADR-0026)
 *
 * The engine runs itself for the other two, so nothing else ships beside it.
 */
import path from "node:path";

/** Set by the compile script (`--define`); unset when this file runs any other way. */
declare const SELFHOST_VERSION: string | undefined;
const version = typeof SELFHOST_VERSION === "string" ? SELFHOST_VERSION : "0.0.0-dev";

const [command, ...rest] = process.argv.slice(2);

switch (command) {
  case "serve": {
    const { useMigrationsFrom } = await import("@selfhost/db");
    // Embedded by the compile script (`--asset`), under the executable's own folder.
    useMigrationsFrom(path.join(import.meta.dirname, "migrations"));
    const { runDaemon } = await import("@selfhost/daemon/run");
    runDaemon({ version, selfLaunch: { command: process.execPath, args: [] } });
    break;
  }
  case "supervisor": {
    const { runSupervisor } = await import("@selfhost/supervisor/run");
    runSupervisor(version);
    break;
  }
  case "static-server": {
    const { runStaticServer } = await import("@selfhost/driver-native");
    const code = runStaticServer(rest[0]);
    if (code !== undefined) process.exit(code);
    break;
  }
  default: {
    const { runCli } = await import("@selfhost/cli/run");
    process.exitCode = await runCli(process.argv.slice(2), version);
  }
}
