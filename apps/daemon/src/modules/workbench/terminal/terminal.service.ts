import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { ORPCError } from "@orpc/server";
import type { TerminalLine, TerminalSession } from "@selfhost/contracts";
import { projectQueries, uuidv7, type ServiceRow } from "@selfhost/db";
import { withPath } from "@selfhost/driver-native";
import type { RuntimeProvider } from "@selfhost/plugin-sdk";
import type { Caller } from "../../../gateway/access.js";
import { buildServiceEnv } from "../../projects/settings/service-env.js";
import type { SecretBox } from "../../../core/secrets/secret-box.js";
import type { AppContext } from "../app-context.js";

const MAX_RUNNING_PER_SERVICE = 3;
const MAX_SESSIONS_PER_SERVICE = 30;
const MAX_LINES_PER_SERVICE = 5000;
const MAX_LINE_CHARS = 8000;
/** Output without a newline (a prompt like "Continue? (y/n)") shows after this pause. */
const PARTIAL_FLUSH_MS = 150;
const MASK = "••••••";

interface Running {
  session: TerminalSession;
  child: ChildProcess;
  secrets: string[];
}

interface ServiceConsole {
  /** Runtime notes already shown in this console: each is said once, not before every command. */
  noted?: Set<string>;
  sessions: TerminalSession[];
  lines: TerminalLine[];
}

export interface TerminalOptions {
  ctx: AppContext;
  secrets: SecretBox;
  runtimes: RuntimeProvider;
  baseEnv: () => Record<string, string>;
  now?: () => number;
}

/** Stop a command and everything it started. */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    setTimeout(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // already gone
      }
    }, 3000).unref();
  }
}

/**
 * The app console (16-v0-feature-parity "Log viewer, stdin" + "terminal"): run shell commands
 * in the app folder with the app's settings and its runtime on PATH, and type into them.
 * Output is kept in memory per service and polled with a cursor.
 */
export class TerminalService {
  readonly #consoles = new Map<string, ServiceConsole>();
  readonly #running = new Map<string, Running>();
  readonly #q;
  #seq = 0;
  readonly #now: () => number;

  constructor(private readonly opts: TerminalOptions) {
    this.#q = projectQueries(opts.ctx.store.t);
    this.#now = opts.now ?? Date.now;
  }

  #console(serviceId: string): ServiceConsole {
    let c = this.#consoles.get(serviceId);
    if (!c) {
      c = { sessions: [], lines: [] };
      this.#consoles.set(serviceId, c);
    }
    return c;
  }

  #push(
    serviceId: string,
    sessionId: string,
    stream: TerminalLine["stream"],
    text: string,
    secrets: string[] = [],
  ) {
    const c = this.#console(serviceId);
    let masked = text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text;
    for (const secret of secrets) masked = masked.split(secret).join(MASK);
    c.lines.push({ seq: ++this.#seq, sessionId, stream, text: masked, ts: this.#now() });
    if (c.lines.length > MAX_LINES_PER_SERVICE)
      c.lines.splice(0, c.lines.length - MAX_LINES_PER_SERVICE);
  }

  async #environment(service: ServiceRow, log: (line: string) => void) {
    const settings = await this.opts.ctx.store.run((db) =>
      this.#q.listEnv(db, service.workspaceId, service.id),
    );
    const { env } = service.plan
      ? buildServiceEnv({
          plan: service.plan,
          settings,
          secrets: this.opts.secrets,
          port: service.port,
        })
      : { env: {} as Record<string, string> };
    let pathDirs: readonly string[] = [];
    let runtimeEnv: Readonly<Record<string, string>> = {};
    try {
      const runtime = await this.opts.runtimes.ensure(service.plan?.runtime, {
        signal: AbortSignal.timeout(120_000),
        log,
        // The app's own environment (Python's .venv), so `python manage.py …` just works.
        workdir: this.opts.ctx.workdir(service),
        ...(service.plan?.packageManager && { packageManager: service.plan.packageManager }),
      });
      pathDirs = runtime.pathDirs;
      runtimeEnv = runtime.env ?? {};
    } catch (error) {
      log(`Couldn't prepare the app's runtime, so using what's on this computer: ${String(error)}`);
    }
    const secretValues = settings
      .filter((s) => s.secret)
      .map((s) => this.opts.secrets.decrypt(s.value))
      .filter((v) => v.length >= 4);
    return {
      env: withPath(
        {
          ...this.opts.baseEnv(),
          ...runtimeEnv,
          ...env,
          FORCE_COLOR: "2",
          TERM: "xterm-256color",
          CI: "1",
        },
        pathDirs,
      ),
      secretValues,
    };
  }

  async run(caller: Caller, serviceId: string, command: string): Promise<TerminalSession> {
    const service = await this.opts.ctx.service(caller, serviceId);
    const running = [...this.#running.values()].filter((r) => r.session.serviceId === service.id);
    if (running.length >= MAX_RUNNING_PER_SERVICE) {
      throw new ORPCError("TOO_MANY_REQUESTS", {
        message: `${MAX_RUNNING_PER_SERVICE} commands are already running. Stop one first.`,
      });
    }
    const session: TerminalSession = {
      id: uuidv7(),
      serviceId: service.id,
      command,
      state: "running",
      exitCode: null,
      startedByUserId: caller.userId,
      startedAt: this.#now(),
      finishedAt: null,
    };
    const c = this.#console(service.id);
    c.sessions.push(session);
    this.#trim(c);
    this.#push(service.id, session.id, "stdin", command);
    await this.opts.ctx.audit(caller, "terminal.command", service.id, {
      command: command.length > 200 ? `${command.slice(0, 200)}…` : command,
    });

    // A runtime note ("Couldn't get Node 20, so…") holds for every command, so it's said once
    // per console (docs/design/tab-contents, O4). Clearing the console shows it again.
    const noted = (c.noted ??= new Set());
    const { env, secretValues } = await this.#environment(service, (line) => {
      if (noted.has(line)) return;
      noted.add(line);
      this.#push(service.id, session.id, "system", line);
    });
    let child: ChildProcess;
    try {
      child = spawn(command, {
        cwd: this.opts.ctx.workdir(service),
        env,
        shell: true,
        windowsHide: true,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      this.#finish(session, "failed", null);
      this.#push(service.id, session.id, "system", `Couldn't start: ${String(error)}`);
      return session;
    }
    this.#running.set(session.id, { session, child, secrets: secretValues });

    for (const stream of ["stdout", "stderr"] as const) {
      let partial = "";
      let timer: NodeJS.Timeout | undefined;
      const flush = () => {
        if (partial) this.#push(service.id, session.id, stream, partial, secretValues);
        partial = "";
      };
      const source = child[stream];
      source?.setEncoding("utf8");
      source?.on("data", (chunk: string) => {
        clearTimeout(timer);
        const parts = (partial + chunk).split(/\r?\n/);
        partial = parts.pop() ?? "";
        for (const line of parts) {
          // Progress bars redraw with \r: keep only the latest state of the line.
          const text = line.includes("\r") ? (line.split("\r").filter(Boolean).pop() ?? "") : line;
          this.#push(service.id, session.id, stream, text, secretValues);
        }
        if (partial) timer = setTimeout(flush, PARTIAL_FLUSH_MS);
      });
      source?.on("end", () => {
        clearTimeout(timer);
        flush();
      });
    }
    child.stdin?.on("error", () => {});
    child.on("error", (error) => {
      this.#push(service.id, session.id, "system", `Couldn't run it: ${error.message}`);
      this.#finish(session, "failed", null);
    });
    child.on("close", (code, signal) => {
      if (session.state === "running") {
        this.#finish(session, code === null && signal ? "killed" : "exited", code);
      }
      const exit =
        session.state === "killed" ? "Stopped" : `Exited with code ${session.exitCode ?? "?"}`;
      this.#push(service.id, session.id, "system", exit);
    });
    return session;
  }

  #finish(session: TerminalSession, state: TerminalSession["state"], exitCode: number | null) {
    session.state = state;
    session.exitCode = exitCode;
    session.finishedAt = this.#now();
    this.#running.delete(session.id);
  }

  #trim(c: ServiceConsole) {
    while (c.sessions.length > MAX_SESSIONS_PER_SERVICE) {
      const index = c.sessions.findIndex((s) => s.state !== "running");
      if (index === -1) break;
      const [gone] = c.sessions.splice(index, 1);
      c.lines = c.lines.filter((l) => l.sessionId !== gone!.id);
    }
  }

  async feed(caller: Caller, serviceId: string, cursor = 0) {
    const service = await this.opts.ctx.service(caller, serviceId);
    const c = this.#consoles.get(service.id);
    const lines = c ? c.lines.filter((l) => l.seq > cursor) : [];
    return {
      sessions: c ? c.sessions.map((s) => ({ ...s })) : [],
      lines: lines.slice(-2000),
      cursor: lines.at(-1)?.seq ?? cursor,
    };
  }

  async #owned(caller: Caller, sessionId: string): Promise<Running> {
    const running = this.#running.get(sessionId);
    if (!running)
      throw new ORPCError("NOT_FOUND", { message: "That command isn't running anymore" });
    // Checks the service is in the caller's workspace.
    await this.opts.ctx.service(caller, running.session.serviceId);
    return running;
  }

  async input(caller: Caller, sessionId: string, data: string): Promise<TerminalSession> {
    const running = await this.#owned(caller, sessionId);
    this.#push(running.session.serviceId, sessionId, "stdin", data, running.secrets);
    running.child.stdin?.write(`${data}\n`);
    return { ...running.session };
  }

  async kill(caller: Caller, sessionId: string): Promise<TerminalSession> {
    const running = await this.#owned(caller, sessionId);
    running.session.state = "killed";
    running.session.finishedAt = this.#now();
    killTree(running.child);
    this.#running.delete(sessionId);
    return { ...running.session };
  }

  async clear(caller: Caller, serviceId: string): Promise<{ cleared: number }> {
    const service = await this.opts.ctx.service(caller, serviceId);
    const c = this.#consoles.get(service.id);
    if (!c) return { cleared: 0 };
    const done = new Set(c.sessions.filter((s) => s.state !== "running").map((s) => s.id));
    c.sessions = c.sessions.filter((s) => !done.has(s.id));
    c.lines = c.lines.filter((l) => !done.has(l.sessionId));
    c.noted?.clear();
    return { cleared: done.size };
  }

  /** Stop the commands of removed services and forget their output. */
  forget(serviceIds: readonly string[]): void {
    for (const running of [...this.#running.values()]) {
      if (serviceIds.includes(running.session.serviceId)) {
        killTree(running.child);
        this.#running.delete(running.session.id);
      }
    }
    for (const id of serviceIds) this.#consoles.delete(id);
  }

  /** Commands don't outlive the daemon (unlike apps, which the supervisor keeps running). */
  shutdown(): void {
    for (const running of this.#running.values()) killTree(running.child);
    this.#running.clear();
  }
}
