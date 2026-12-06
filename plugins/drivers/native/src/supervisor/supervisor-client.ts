import { spawn } from "node:child_process";
import net from "node:net";
import readline from "node:readline";
import {
  PROTOCOL_VERSION,
  decodeSupervisorMessage,
  encodeMessage,
  type DaemonMessage,
  type ProcessSpec,
  type ProcessState,
  type SupervisorMessage,
} from "@selfhost/supervisor-protocol";

export class SupervisorError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SupervisorError";
  }
}

type Request = DaemonMessage extends infer M
  ? M extends { reqId: string }
    ? Omit<M, "reqId">
    : never
  : never;

const REQUEST_TIMEOUT_MS = 60_000;

/** One connection to selfhost-supervisor (ADR-0013): request/reply plus pushed state events. */
export class SupervisorClient {
  readonly #socket: net.Socket;
  readonly #pending = new Map<
    string,
    { resolve: (m: SupervisorMessage) => void; reject: (e: Error) => void }
  >();
  readonly #listeners = new Set<(state: ProcessState) => void>();
  #nextId = 0;
  #closed = false;
  readonly closed: Promise<void>;
  /** Supervisor version and the process table it reported on connect. */
  supervisorVersion = "";
  supervisorPid: number | undefined;
  initialProcesses: ProcessState[] = [];

  private constructor(socket: net.Socket) {
    this.#socket = socket;
    readline
      .createInterface({ input: socket })
      .on("line", (line) => this.#onLine(line))
      // readline re-throws the socket's errors unless it has its own listener; the socket's
      // handler below deals with them (a supervisor that went away mid-write: EPIPE).
      .on("error", () => {});
    this.closed = new Promise((resolve) => {
      socket.once("close", () => {
        this.#closed = true;
        for (const { reject } of this.#pending.values()) {
          reject(new SupervisorError("DISCONNECTED", "The supervisor connection closed"));
        }
        this.#pending.clear();
        resolve();
      });
    });
    socket.on("error", () => socket.destroy());
  }

  /** Connect and handshake; rejects if nothing listens on `pipePath`. */
  static async connect(pipePath: string): Promise<SupervisorClient> {
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect(pipePath);
      s.once("connect", () => {
        s.off("error", reject);
        resolve(s);
      });
      s.once("error", reject);
    });
    const client = new SupervisorClient(socket);
    const hello = await client.#request({ type: "hello", protocolVersion: PROTOCOL_VERSION });
    if (hello.type !== "hello") throw new SupervisorError("PROTOCOL", "Unexpected handshake reply");
    client.supervisorVersion = hello.supervisorVersion;
    client.supervisorPid = hello.pid;
    client.initialProcesses = hello.processes;
    return client;
  }

  get isClosed(): boolean {
    return this.#closed;
  }

  onState(listener: (state: ProcessState) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async start(spec: ProcessSpec): Promise<void> {
    await this.#request({ type: "start", spec });
  }

  async stop(id: string, graceMs: number): Promise<void> {
    await this.#request({ type: "stop", id, graceMs });
  }

  async list(): Promise<ProcessState[]> {
    const reply = await this.#request({ type: "list" });
    return reply.type === "list" ? reply.processes : [];
  }

  close(): void {
    this.#socket.end();
  }

  #request(message: Request): Promise<SupervisorMessage> {
    if (this.#closed) {
      return Promise.reject(new SupervisorError("DISCONNECTED", "Not connected to the supervisor"));
    }
    const reqId = String(++this.#nextId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(reqId);
        reject(new SupervisorError("TIMEOUT", `The supervisor didn't answer "${message.type}"`));
      }, REQUEST_TIMEOUT_MS);
      this.#pending.set(reqId, {
        resolve: (m) => {
          clearTimeout(timer);
          if (m.type === "error") reject(new SupervisorError(m.code, m.message));
          else resolve(m);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.#socket.write(encodeMessage({ ...message, reqId } as DaemonMessage));
    });
  }

  #onLine(line: string): void {
    let message: SupervisorMessage;
    try {
      message = decodeSupervisorMessage(line);
    } catch {
      return;
    }
    if (message.type === "state") {
      for (const listener of this.#listeners) listener(message.process);
      return;
    }
    const pending = this.#pending.get(message.reqId);
    if (pending) {
      this.#pending.delete(message.reqId);
      pending.resolve(message);
    }
  }
}

export interface SupervisorLaunch {
  pipePath: string;
  /** How to start the supervisor when it isn't running (e.g. node + its main.js). */
  command: string;
  args: readonly string[];
  env?: Record<string, string>;
}

/**
 * Connect to the supervisor, starting it first if needed. It is spawned detached so it outlives
 * the daemon (ADR-0013); on Windows that also takes it out of the daemon's kill-on-close job.
 */
export async function connectOrStartSupervisor(
  launch: SupervisorLaunch,
  timeoutMs = 10_000,
): Promise<SupervisorClient> {
  try {
    return await SupervisorClient.connect(launch.pipePath);
  } catch {
    // not running yet
  }
  const child = spawn(launch.command, [...launch.args], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...(launch.env ?? process.env), SELFHOST_SUPERVISOR_PIPE: launch.pipePath },
  });
  child.unref();
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
    try {
      return await SupervisorClient.connect(launch.pipePath);
    } catch (error) {
      lastError = error;
    }
  }
  throw new SupervisorError(
    "UNAVAILABLE",
    `The supervisor didn't start: ${lastError instanceof Error ? lastError.message : "timed out"}`,
  );
}
