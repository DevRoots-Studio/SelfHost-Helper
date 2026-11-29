import { spawn, type ChildProcess } from "node:child_process";
import {
  LogWriter,
  signalTree,
  type ProcessSpec,
  type ProcessState,
} from "@selfhost/supervisor-protocol";
import { CRASH_LOOP, STABLE_AFTER_MS, decideOnExit } from "./restart-policy.js";

/** After a forced kill, how long to wait for the exit before giving up on it. */
const FORCE_WAIT_MS = 5000;

interface Entry {
  spec: ProcessSpec;
  state: ProcessState;
  log: LogWriter;
  child?: ChildProcess;
  /** Resolves when the current child has fully exited. */
  exited?: Promise<void>;
  stopRequested: boolean;
  failureTimes: number[];
  consecutiveFailures: number;
  restartTimer?: NodeJS.Timeout;
}

export class ProcessError extends Error {
  constructor(
    readonly code: "ALREADY_RUNNING" | "NOT_FOUND",
    message: string,
  ) {
    super(message);
  }
}

const isLive = (state: ProcessState["state"]) => state !== "exited" && state !== "crashed";

/**
 * Owns app processes (ADR-0013): spawns them with argument arrays (never a shell), writes their
 * output to log segments, applies the restart policy and stops whole process trees.
 */
export class ProcessManager {
  readonly #entries = new Map<string, Entry>();
  readonly #onState: (state: ProcessState) => void;
  readonly #now: () => number;

  constructor(opts: { onState?: (state: ProcessState) => void; now?: () => number } = {}) {
    this.#onState = opts.onState ?? (() => {});
    this.#now = opts.now ?? Date.now;
  }

  list(): ProcessState[] {
    return [...this.#entries.values()].map((e) => ({ ...e.state }));
  }

  get(id: string): ProcessState | undefined {
    const entry = this.#entries.get(id);
    return entry && { ...entry.state };
  }

  start(spec: ProcessSpec): ProcessState {
    const existing = this.#entries.get(spec.id);
    if (existing && isLive(existing.state.state)) {
      throw new ProcessError("ALREADY_RUNNING", `Process ${spec.id} is already running`);
    }
    const entry: Entry = {
      spec,
      state: {
        id: spec.id,
        pid: null,
        state: "starting",
        restarts: 0,
        startedAt: null,
        exitCode: null,
      },
      log: new LogWriter(spec.logDir, { deploymentId: spec.deploymentId }),
      stopRequested: false,
      failureTimes: [],
      consecutiveFailures: 0,
    };
    this.#entries.set(spec.id, entry);
    this.#spawn(entry);
    return { ...entry.state };
  }

  async stop(id: string, graceMs: number): Promise<void> {
    const entry = this.#entries.get(id);
    if (!entry) throw new ProcessError("NOT_FOUND", `No process ${id}`);
    entry.stopRequested = true;
    if (entry.restartTimer) {
      clearTimeout(entry.restartTimer);
      entry.restartTimer = undefined;
      entry.log.system("Stopped");
      this.#update(entry, { state: "exited", pid: null });
      return;
    }
    const { child, exited } = entry;
    if (!child?.pid || !exited || !isLive(entry.state.state)) return;
    this.#update(entry, { state: "stopping" });
    entry.log.system("Stopping…");
    const asked = graceMs > 0 && (await signalTree(child.pid, false));
    if (asked && (await within(exited, graceMs))) return;
    if (asked)
      entry.log.system(`Still running after ${Math.round(graceMs / 1000)}s; forcing it to stop`);
    await signalTree(child.pid, true);
    await within(exited, FORCE_WAIT_MS);
  }

  /** Stop everything (the supervisor itself is shutting down). */
  async shutdown(graceMs: number): Promise<void> {
    await Promise.all(
      [...this.#entries.values()]
        .filter((e) => isLive(e.state.state))
        .map((e) => this.stop(e.spec.id, graceMs)),
    );
  }

  write(id: string, data: string): void {
    this.#entries.get(id)?.child?.stdin?.write(data);
  }

  #spawn(entry: Entry): void {
    const { spec } = entry;
    let child: ChildProcess;
    try {
      child = spawn(spec.command, spec.args, {
        cwd: spec.cwd,
        env: spec.env,
        stdio: ["pipe", "pipe", "pipe"],
        // Unix: own process group so the whole tree can be signalled; Windows: no console window.
        detached: process.platform !== "win32",
        windowsHide: true,
      });
    } catch (error) {
      // Synchronous spawn failures (e.g. invalid arguments) behave like a failed start.
      entry.log.system(`Could not start: ${(error as Error).message}`);
      this.#onExit(entry, null, 0);
      return;
    }
    entry.child = child;
    const startedAt = this.#now();
    let settled = false;
    entry.exited = new Promise<void>((resolve) => {
      const finish = (exitCode: number | null) => {
        if (settled) return;
        settled = true;
        entry.log.flush();
        resolve();
        this.#onExit(entry, exitCode, this.#now() - startedAt);
      };
      child.once("error", (error) => {
        entry.log.system(`Could not start: ${error.message}`);
        // If it never spawned there is no "close" coming for a running process.
        if (child.pid === undefined) finish(null);
      });
      child.once("close", (code, signal) => {
        if (settled) return;
        // A stop we asked for is "Stopped" however the app went: on Windows a forced stop
        // (taskkill /F) looks like exit code 1, and apps often exit 1 on SIGTERM.
        if (entry.stopRequested) {
          entry.log.system("Stopped");
          finish(null);
          return;
        }
        entry.log.system(signal ? `Stopped by ${signal}` : `Exited with code ${code ?? "unknown"}`);
        finish(code);
      });
    });
    child.stdout?.setEncoding("utf8").on("data", (d: string) => entry.log.write("stdout", d));
    child.stderr?.setEncoding("utf8").on("data", (d: string) => entry.log.write("stderr", d));
    child.stdin?.on("error", () => {}); // the app closing stdin must not crash the supervisor
    child.once("spawn", () => {
      entry.log.system(`Started (pid ${child.pid})`);
      this.#update(entry, { state: "running", pid: child.pid ?? null, startedAt, exitCode: null });
    });
  }

  #onExit(entry: Entry, exitCode: number | null, ranForMs: number): void {
    entry.child = undefined;
    const now = this.#now();
    if (ranForMs >= STABLE_AFTER_MS) entry.consecutiveFailures = 0;
    if (exitCode !== 0 && !entry.stopRequested) {
      entry.consecutiveFailures++;
      entry.failureTimes = [...entry.failureTimes, now].filter(
        (t) => now - t < CRASH_LOOP.windowMs,
      );
    }
    const decision = decideOnExit({
      policy: entry.spec.restartPolicy,
      exitCode,
      stopRequested: entry.stopRequested,
      failureTimes: entry.failureTimes,
      consecutiveFailures: entry.consecutiveFailures,
      now,
    });
    if (decision.action === "settle") {
      if (decision.state === "crashed" && entry.spec.restartPolicy !== "never") {
        entry.log.system("Crashed repeatedly; not restarting it until it's started again");
      }
      this.#update(entry, { state: decision.state, pid: null, exitCode });
      return;
    }
    entry.log.system(`Restarting in ${Math.round(decision.delayMs / 1000)}s`);
    this.#update(entry, { state: "starting", pid: null, exitCode });
    entry.restartTimer = setTimeout(() => {
      entry.restartTimer = undefined;
      this.#update(entry, { restarts: entry.state.restarts + 1 });
      this.#spawn(entry);
    }, decision.delayMs);
  }

  #update(entry: Entry, patch: Partial<ProcessState>): void {
    entry.state = { ...entry.state, ...patch };
    this.#onState({ ...entry.state });
  }
}

/** Resolves true if `promise` settles within `ms`. */
function within(promise: Promise<void>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}
