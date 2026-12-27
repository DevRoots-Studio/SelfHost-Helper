/**
 * The single-file engine, `selfhost` (ADR-0059). Bun compiles this into one executable
 * (scripts/compile.mjs) holding the daemon, the supervisor, the static file server and the CLI:
 *
 *   selfhost serve                  the engine
 *   selfhost supervisor             the supervisor, started by the engine (ADR-0013)
 *   selfhost static-server <root>   a static site's server, started by the supervisor
 *   selfhost start | stop           the engine in the background, or stopped
 *   selfhost install | uninstall    installed for this user, started at login (or removed)
 *   selfhost update [--check]       the newest release, checked against the release key
 *   selfhost status | pair | tools  the command line (ADR-0026)
 *
 * Opened on Windows without a command (double-clicked after downloading), it installs itself.
 *
 * The engine runs itself for the other two, so nothing else ships beside it.
 */
import fs from "node:fs";
import path from "node:path";
import { checkArgs } from "./command-args.js";

/** Set by the compile script (`--define`); unset when this file runs any other way. */
declare const SELFHOST_VERSION: string | undefined;
declare const SELFHOST_RELEASE_PUBLIC_KEY: string | undefined;
const version = typeof SELFHOST_VERSION === "string" ? SELFHOST_VERSION : "0.0.0-dev";
const releaseKey =
  typeof SELFHOST_RELEASE_PUBLIC_KEY === "string" && SELFHOST_RELEASE_PUBLIC_KEY
    ? SELFHOST_RELEASE_PUBLIC_KEY
    : undefined;

const [command, ...rest] = process.argv.slice(2);

const asked = checkArgs(command, rest);
if (asked.do === "refuse") {
  console.error(asked.message);
  process.exit(1);
}

// Asking for help goes to the command line, which has the text.
switch (asked.do === "help" ? "help" : command) {
  case "serve": {
    const { useMigrationsFrom, useSqliteAddon } = await import("@selfhost/db");
    // Embedded by the compile script (`--asset`), under the executable's own folder.
    useMigrationsFrom(path.join(import.meta.dirname, "migrations"));
    // Embedded too (compiled builds only), so SQLite doesn't depend on the build machine's files.
    const { default: sqliteAddon } = await import("./sqlite-addon.js");
    if (sqliteAddon) useSqliteAddon(sqliteAddon);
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
  case "start":
  case "stop":
  case "install":
  case "uninstall":
  case "update": {
    const commands = await import("./install/commands.js");
    try {
      if (command === "install") await commands.install(version);
      else if (command === "update") {
        await commands.update(version, releaseKey, { check: rest.includes("--check") });
      } else if (command === "uninstall") await commands.uninstall();
      else if (command === "stop") {
        console.log((await commands.stopEngine()) ? "Stopped." : "The engine isn't running.");
      } else {
        const { exe, logFile } = commands.thisLayout();
        // The installed copy when there is one, so the login start and this agree.
        const program = fs.existsSync(exe) ? exe : process.execPath;
        const started = await commands.startEngine({ exe: program, logFile });
        console.log(started ? "The engine is running." : "The engine was already running.");
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    break;
  }
  case undefined: {
    const commands = await import("./install/commands.js");
    const installed = path.resolve(commands.thisLayout().exe) === path.resolve(process.execPath);
    if (process.platform === "win32" && !installed) {
      // Double-clicked after downloading: install, and keep the window open to read it.
      try {
        await commands.install(version);
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      }
      console.log("\nPress Enter to close this window.");
      await new Promise((resolve) => process.stdin.once("data", resolve));
      process.exit();
    }
    const { runCli } = await import("@selfhost/cli/run");
    process.exitCode = await runCli([], version);
    break;
  }
  default: {
    const { runCli } = await import("@selfhost/cli/run");
    // Only the question is passed on: other words beside --help mustn't get in its way.
    const args = asked.do === "help" && command ? [command, "--help"] : process.argv.slice(2);
    process.exitCode = await runCli(args, version);
  }
}
