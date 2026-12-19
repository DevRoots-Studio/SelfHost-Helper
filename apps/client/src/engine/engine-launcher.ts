import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** How to run the engine: the installed executable, or (development) Node and the daemon. */
export interface EngineCommand {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}

export interface EngineLauncherDeps {
  /**
   * How to start the engine, or undefined when this client can't (see {@link launchPlan}). Asked
   * each time: installing the engine makes a plan where there was none.
   */
  plan: () => EngineCommand | undefined;
  /** Where the engine's output goes, so a failed start can say why. */
  logFile: string;
  /** Resolves true once the engine answers on its local pipe. */
  probe(): Promise<boolean>;
  /** Give up waiting after this long (default 30 s: the first start runs migrations). */
  timeoutMs?: number;
  /**
   * Runs before each start, once the engine is known not to answer (an installed engine older than
   * this app updates itself here). Its failures are logged; the start goes on.
   */
  beforeStart?: () => Promise<void>;
  /** Test seam. */
  spawn?: typeof spawn;
}

export class EngineStartError extends Error {
  override readonly name = "EngineStartError";
}

/** The last `lines` non-empty lines of a file, or "" if it can't be read. */
export function tail(file: string, lines = 8): string {
  try {
    const text = fs.readFileSync(file, "utf8");
    return text.split(/\r?\n/).filter(Boolean).slice(-lines).join("\n");
  } catch {
    return "";
  }
}

/**
 * Starts the engine on this computer (ADR-0014). It is spawned detached with its output in a log
 * file, so it keeps running (and keeps apps running) after the client quits. The installed engine
 * also starts itself at login (ADR-0059).
 */
export class EngineLauncher {
  #pending: Promise<void> | undefined;

  constructor(private readonly deps: EngineLauncherDeps) {}

  /** Whether this client knows how to start the engine (in an installed app: it's installed). */
  get canStart(): boolean {
    return this.deps.plan() !== undefined;
  }

  /** Whether a start is in progress. */
  get starting(): boolean {
    return this.#pending !== undefined;
  }

  /** Start the engine and wait until it answers. Concurrent calls share one start. */
  start(): Promise<void> {
    this.#pending ??= this.#start().finally(() => (this.#pending = undefined));
    return this.#pending;
  }

  async #start(): Promise<void> {
    const plan = this.deps.plan();
    if (!plan) throw new EngineStartError("The engine isn't installed on this computer.");
    if (await this.deps.probe()) return; // someone else started it meanwhile
    if (this.deps.beforeStart) {
      try {
        await this.deps.beforeStart();
      } catch (error) {
        console.error(error instanceof Error ? error.message : error);
      }
      if (await this.deps.probe()) return; // the update started it
    }

    fs.mkdirSync(path.dirname(this.deps.logFile), { recursive: true });
    // For this user only: the engine prints the owner setup code before anyone claimed it.
    const log = fs.openSync(this.deps.logFile, "a", 0o600);
    if (process.platform !== "win32") fs.fchmodSync(log, 0o600);
    fs.writeSync(log, `\n--- starting the engine at ${new Date().toISOString()} ---\n`);
    let exit: { code: number | null; signal: string | null } | undefined;
    let spawnError: Error | undefined;
    try {
      const run = withoutInheritedFds(plan.command, plan.args);
      const child = (this.deps.spawn ?? spawn)(run.command, [...run.args], {
        detached: true,
        stdio: ["ignore", log, log],
        windowsHide: true,
        env: plan.env,
      });
      child.once("error", (error) => (spawnError = error));
      child.once("exit", (code, signal) => (exit = { code, signal }));
      child.unref();
    } finally {
      fs.closeSync(log); // the child has its own copy
    }

    const deadline = Date.now() + (this.deps.timeoutMs ?? 30_000);
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (spawnError) {
        const missing = (spawnError as NodeJS.ErrnoException).code === "ENOENT";
        throw new EngineStartError(
          missing
            ? `Couldn't run "${plan.command}". The engine needs Node.js 22 or newer on this computer.`
            : `Couldn't start the engine: ${spawnError.message}`,
        );
      }
      if (await this.deps.probe()) return;
      if (exit) {
        // Another engine may have won a race for the pipe; it counts if it answers.
        if (await this.deps.probe()) return;
        if (exit.code === 127) {
          // The shell that closes inherited descriptors couldn't find the command.
          throw new EngineStartError(
            `Couldn't run "${plan.command}". The engine needs Node.js 22 or newer on this computer.`,
          );
        }
        const why = tail(this.deps.logFile);
        throw new EngineStartError(
          `The engine stopped right after starting (${exit.signal ?? `exit code ${exit.code}`}).` +
            (why ? `\n${why}` : ""),
        );
      }
    }
    throw new EngineStartError(
      `The engine didn't answer within ${Math.round((this.deps.timeoutMs ?? 30_000) / 1000)} seconds. ` +
        `Its log is at ${this.deps.logFile}.`,
    );
  }
}

const BASH = ["/bin/bash", "/usr/bin/bash"];

/**
 * Run `command` with only stdin, stdout and stderr open (macOS, Linux). A spawned child inherits
 * every descriptor its parent didn't mark close-on-exec, and Chromium leaves plenty open: the GPU
 * device, profile files, IPC sockets, the DevTools port. The engine outlives the app and hands
 * them on to the supervisor and every app it runs, so they'd stay open for good. Node can't close
 * them before exec, so a shell does, then execs the command (same pid). Windows only passes on
 * handles marked inheritable, so there it runs as is.
 */
export function withoutInheritedFds(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = fs.existsSync,
): { command: string; args: readonly string[] } {
  const bash = platform === "win32" ? undefined : BASH.find(exists);
  if (!bash) return { command, args };
  const closeAll =
    'for fd in $(ls /proc/$$/fd 2>/dev/null || ls /dev/fd); do [ "$fd" -gt 2 ] && eval "exec $fd>&-"; done 2>/dev/null; exec "$@"';
  return { command: bash, args: ["-c", closeAll, "selfhost-engine", command, ...args] };
}

/**
 * Where the engine comes from. An installed app runs the engine installed for this user
 * (`selfhost serve`, ADR-0059); without one, there's nothing to start until it's installed.
 * Development and the monorepo run the built daemon with the system Node (Electron's own Node
 * can't load the daemon's native modules).
 *
 * The client only starts an engine when it's sure which one it would get: the default pipe, or a
 * custom pipe together with an explicit data folder. A custom pipe alone (as in the walkthrough
 * scripts) would otherwise start an engine on this user's real data behind an unexpected pipe.
 */
export function launchPlan(options: {
  env: NodeJS.ProcessEnv;
  localEndpoint: string;
  /** The endpoint used when SELFHOST_LOCAL_PIPE is not set. */
  defaultEndpoint: string;
  /** Development: the daemon's built entry, if found. */
  daemonEntry?: string | undefined;
  /** An installed app: where the engine's executable is installed. */
  engineExe?: string | undefined;
  exists?: (file: string) => boolean;
}): EngineCommand | undefined {
  const { env, localEndpoint, defaultEndpoint } = options;
  const exists = options.exists ?? fs.existsSync;
  const customPipe = localEndpoint !== defaultEndpoint;
  if (customPipe && !env.SELFHOST_DATA_DIR) return undefined;

  const childEnv: NodeJS.ProcessEnv = { ...env };
  // Electron-only variables would change how a Node child behaves.
  for (const key of Object.keys(childEnv)) {
    if (key.startsWith("ELECTRON_")) delete childEnv[key];
  }
  // Always where this client looks, whatever SELFHOST_LISTEN the client inherited.
  childEnv.SELFHOST_LISTEN = `pipe:${localEndpoint}`;

  const override = env.SELFHOST_DAEMON_ENTRY;
  if (options.engineExe && !override) {
    if (!exists(options.engineExe)) return undefined;
    return { command: options.engineExe, args: ["serve"], env: childEnv };
  }
  const entry = override ?? options.daemonEntry;
  if (!entry || !exists(entry)) return undefined;
  return { command: env.SELFHOST_DAEMON_NODE ?? "node", args: [entry], env: childEnv };
}
