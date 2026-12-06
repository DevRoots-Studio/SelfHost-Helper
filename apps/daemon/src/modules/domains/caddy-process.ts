import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

export type CaddyState = "off" | "installing" | "starting" | "running" | "failed";

export interface CaddyLogEntry {
  level?: string;
  logger?: string;
  msg?: string;
  error?: string;
  identifier?: string;
  ts?: number;
}

const KEEP_LINES = 400;
const BACKOFF_MS = [2_000, 5_000, 15_000];

/**
 * Runs Caddy with the engine's configuration file (ADR-0052): started when there are domains,
 * restarted when they change (its admin API is off), stopped when there are none. Crashes are
 * retried a few times; a port it may not use is reported, not retried.
 */
export class CaddyProcess {
  #child: ChildProcess | undefined;
  #config: object | null = null;
  #state: CaddyState = "off";
  #error: string | null = null;
  #log: CaddyLogEntry[] = [];
  #attempt = 0;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly o: {
      dataDir: string;
      executable: () => Promise<string>;
      onChange?: () => void;
    },
  ) {}

  get state(): CaddyState {
    return this.#state;
  }
  get error(): string | null {
    return this.#error;
  }
  /** Recent log entries, oldest first. */
  get log(): readonly CaddyLogEntry[] {
    return this.#log;
  }

  /** Run with this configuration (restarting if it runs), or stop with null. */
  apply(config: object | null): Promise<void> {
    const next = this.#chain
      .catch(() => undefined)
      .then(async () => {
        this.#config = config;
        this.#attempt = 0;
        clearTimeout(this.#retry);
        await this.#stop();
        if (config) await this.#start();
        else this.#set("off", null);
      });
    this.#chain = next.catch(() => undefined);
    return next;
  }

  async shutdown(): Promise<void> {
    clearTimeout(this.#retry);
    this.#config = null;
    await this.#stop();
  }

  #set(state: CaddyState, error: string | null) {
    this.#state = state;
    this.#error = error;
    this.o.onChange?.();
  }

  async #start(): Promise<void> {
    const dir = path.join(this.o.dataDir, "caddy");
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, "caddy.json");
    fs.writeFileSync(file, JSON.stringify(this.#config, null, 2), { mode: 0o600 });
    this.#set("installing", null);
    let exe: string;
    try {
      exe = await this.o.executable();
    } catch (error) {
      this.#set(
        "failed",
        `Couldn't get Caddy: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    this.#set("starting", null);
    const child = spawn(exe, ["run", "--config", file], {
      cwd: dir,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        // Caddy keeps its own state (autosaved config) here, not in the user's home.
        XDG_CONFIG_HOME: path.join(dir, "config"),
        XDG_DATA_HOME: path.join(dir, "data"),
      },
    });
    this.#child = child;
    let lastError: string | null = null;
    const read = (stream: NodeJS.ReadableStream | null) => {
      if (!stream) return;
      const lines = createInterface({ input: stream });
      // readline re-throws the stream's errors unless it has its own listener.
      lines.on("error", () => {});
      lines.on("line", (line) => {
        let entry: CaddyLogEntry;
        try {
          entry = JSON.parse(line) as CaddyLogEntry;
        } catch {
          entry = { level: "info", msg: line };
        }
        this.#log.push(entry);
        if (this.#log.length > KEEP_LINES) this.#log.splice(0, this.#log.length - KEEP_LINES);
        if (entry.level === "error" || entry.level === "fatal")
          lastError = entry.error ?? entry.msg ?? line;
        if (entry.msg === "serving initial configuration" && this.#child === child) {
          this.#attempt = 0;
          this.#set("running", null);
        } else this.o.onChange?.();
      });
    };
    read(child.stdout);
    read(child.stderr);
    child.on("error", (error) => {
      if (this.#child === child) this.#set("failed", error.message);
    });
    child.on("exit", (code) => {
      if (this.#child !== child) return; // stopped on purpose
      this.#child = undefined;
      const reason = explain(lastError ?? `Caddy stopped (exit code ${code ?? "unknown"}).`);
      const bind = /permission denied|address already in use|only one usage/i.test(lastError ?? "");
      if (this.#config && !bind && this.#attempt < BACKOFF_MS.length) {
        this.#set("failed", reason);
        this.#retry = setTimeout(() => void this.apply(this.#config), BACKOFF_MS[this.#attempt++]);
        this.#retry.unref();
      } else this.#set("failed", reason);
    });
  }

  async #stop(): Promise<void> {
    const child = this.#child;
    this.#child = undefined;
    if (!child || child.exitCode !== null) return;
    await new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      if (process.platform === "win32" && child.pid) {
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      } else child.kill("SIGTERM");
      setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 5_000).unref();
    });
  }
}

/** Caddy's error, with what to do about the usual ones. */
export function explain(error: string): string {
  const port = /listen tcp [^:]*:(\d+)/.exec(error)?.[1];
  if (/permission denied/i.test(error) && port) {
    return process.platform === "linux"
      ? `This computer doesn't let the engine use port ${port}. Use ports above 1024 in Settings → Domains (and forward 80 and 443 to them on your router), or allow it: sudo setcap cap_net_bind_service=+ep on the engine's Caddy.`
      : `This computer doesn't let the engine use port ${port}. Use ports above 1024 in Settings → Domains and forward 80 and 443 to them on your router.`;
  }
  if (/address already in use|only one usage/i.test(error) && port) {
    return `Another program already uses port ${port}. Stop it, or choose other ports in Settings → Domains.`;
  }
  return error;
}
