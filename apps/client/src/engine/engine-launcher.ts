import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** How to run the engine: a Node binary and the daemon's entry script. */
export interface EngineCommand {
  command: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}

export interface EngineLauncherDeps {
  /** How to start the engine, or undefined when this client can't (see {@link LaunchPlan}). */
  plan: EngineCommand | undefined;
  /** Where the engine's output goes, so a failed start can say why. */
  logFile: string;
  /** Resolves true once the engine answers on its local pipe. */
  probe(): Promise<boolean>;
  /** Give up waiting after this long (default 30 s: the first start runs migrations). */
  timeoutMs?: number;
  /**
   * Gets the engine ready before the first start: an installed app copies it out of the app's
   * folder (ADR-0057) and checks its files (ADR-0032). Resolves with what's wrong, or undefined
   * when it's ready. Only for the engine an installed app ships.
   */
  prepare?: (() => Promise<string | undefined>) | undefined;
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
 * file, so it keeps running (and keeps apps running) after the client quits. Running it as a
 * per-user agent that starts at login comes with packaging; until then the client starts it.
 */
export class EngineLauncher {
  #pending: Promise<void> | undefined;
  #prepared: Promise<void> | undefined;

  constructor(private readonly deps: EngineLauncherDeps) {}

  /** Whether this client knows how to start the engine. */
  get canStart(): boolean {
    return this.deps.plan !== undefined;
  }

  /** Whether a start is in progress. */
  get starting(): boolean {
    return this.#pending !== undefined;
  }

  /**
   * Get the engine ready to start (see {@link EngineLauncherDeps.prepare}), once: a failure is
   * tried again on the next call. Also before anything else points at its files (the login agent).
   */
  prepare(): Promise<void> {
    const prepare = this.deps.prepare;
    if (!prepare) return Promise.resolve();
    this.#prepared ??= (async () => {
      const problem = await prepare();
      if (problem) {
        throw new EngineStartError(
          `The engine in this installation is damaged or was changed (${problem}), so it wasn't ` +
            "started. Reinstall SelfHost Helper.",
        );
      }
    })().catch((error: unknown) => {
      this.#prepared = undefined;
      throw error;
    });
    return this.#prepared;
  }

  /** Start the engine and wait until it answers. Concurrent calls share one start. */
  start(): Promise<void> {
    this.#pending ??= this.#start().finally(() => (this.#pending = undefined));
    return this.#pending;
  }

  async #start(): Promise<void> {
    const plan = this.deps.plan;
    if (!plan) throw new EngineStartError("This app doesn't know where the engine is installed.");
    if (await this.deps.probe()) return; // someone else started it meanwhile
    await this.prepare();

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
 * Where the engine comes from. Development and the monorepo run the built daemon with the system
 * Node: Electron's own Node can't load the daemon's native modules (better-sqlite3 is built for
 * Node's ABI). Packaging will bundle a Node runtime and point these at it.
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
  /** The daemon's built entry, if found. */
  daemonEntry: string | undefined;
  /** The Node that runs it; an installed app ships its own. Defaults to `node` on the PATH. */
  node?: string;
  /**
   * The entry is made by the launcher's prepare step (an installed app's copy, ADR-0057), so it
   * needn't exist yet.
   */
  preparedEntry?: boolean;
}): EngineCommand | undefined {
  const { env, localEndpoint, defaultEndpoint } = options;
  const override = env.SELFHOST_DAEMON_ENTRY;
  const entry = override ?? options.daemonEntry;
  if (!entry) return undefined;
  if ((override || !options.preparedEntry) && !fs.existsSync(entry)) return undefined;
  const customPipe = localEndpoint !== defaultEndpoint;
  if (customPipe && !env.SELFHOST_DATA_DIR) return undefined;

  const childEnv: NodeJS.ProcessEnv = { ...env };
  // Electron-only variables would change how a Node child behaves.
  for (const key of Object.keys(childEnv)) {
    if (key.startsWith("ELECTRON_")) delete childEnv[key];
  }
  // Always where this client looks, whatever SELFHOST_LISTEN the client inherited.
  childEnv.SELFHOST_LISTEN = `pipe:${localEndpoint}`;
  return {
    command: env.SELFHOST_DAEMON_NODE ?? options.node ?? "node",
    args: [entry],
    env: childEnv,
  };
}
