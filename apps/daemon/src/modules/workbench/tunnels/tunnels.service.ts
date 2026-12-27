import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import type { TunnelStatus } from "@selfhost/contracts";
import { projectQueries, uuidv7, type ServiceRow, type TunnelRow } from "@selfhost/db";
import type { Caller } from "../../../gateway/access.js";
import type { EventBus } from "../../../core/events/event-bus.js";
import type { SecretBox } from "../../../core/secrets/secret-box.js";
import type { AppContext } from "../app-context.js";
import type { Cloudflared } from "./cloudflared.js";

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const CONNECTED = /Registered tunnel connection|Connection [0-9a-f-]+ registered/i;
const MAX_LOG_LINES = 80;
const MAX_RESTARTS = 5;

type State = TunnelStatus["state"];

interface Live {
  state: State;
  publicUrl: string | null;
  error: string | null;
  logs: string[];
  child?: ChildProcess;
  /** Set when we stop it on purpose, so exiting isn't treated as a failure. */
  stopping: boolean;
  restarts: number;
}

export interface TunnelsOptions {
  ctx: AppContext;
  secrets: SecretBox;
  cloudflared: Cloudflared;
  events?: EventBus;
  now?: () => number;
}

function stopProcess(child: ChildProcess | undefined) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } else {
    child.kill("SIGTERM");
  }
}

/**
 * Public addresses through Cloudflare (16-v0-feature-parity "Cloudflare tunnels"): a quick tunnel
 * needs no account; a named tunnel runs with the user's connector token. cloudflared runs as a
 * child of the daemon and enabled tunnels start again when the daemon starts.
 */
export class TunnelsService {
  readonly #log = new Logger("Tunnels");
  readonly #live = new Map<string, Live>();
  readonly #q;
  readonly #now: () => number;

  constructor(private readonly opts: TunnelsOptions) {
    this.#q = projectQueries(opts.ctx.store.t);
    this.#now = opts.now ?? Date.now;
  }

  /** Tell open clients the tunnel's state changed. */
  #emit(service: ServiceRow, state: State): void {
    this.opts.events?.emit("tunnel.changed", service.workspaceId, {
      projectId: service.projectId,
      serviceId: service.id,
      state,
    });
  }

  async #row(workspaceId: string, serviceId: string): Promise<TunnelRow | undefined> {
    return this.opts.ctx.store.run((db) => this.#q.getTunnel(db, workspaceId, serviceId));
  }

  #status(row: TunnelRow | undefined, live: Live | undefined): TunnelStatus {
    return {
      configured: row !== undefined,
      kind: (row?.kind as TunnelStatus["kind"]) ?? null,
      hostname: row?.hostname ?? null,
      autoStart: row?.enabled ?? false,
      state: live?.state ?? "off",
      publicUrl: live?.publicUrl ?? null,
      error: live?.error ?? null,
      logs: live?.logs.slice(-MAX_LOG_LINES) ?? [],
    };
  }

  async get(caller: Caller, serviceId: string): Promise<TunnelStatus> {
    const service = await this.opts.ctx.service(caller, serviceId);
    return this.#status(
      await this.#row(caller.workspaceId, service.id),
      this.#live.get(service.id),
    );
  }

  async start(
    caller: Caller,
    input: {
      id: string;
      kind: "quick" | "token";
      token?: string;
      hostname?: string;
      autoStart: boolean;
    },
  ): Promise<TunnelStatus> {
    const service = await this.opts.ctx.service(caller, input.id);
    const existing = await this.#row(caller.workspaceId, service.id);
    if (input.kind === "quick" && service.port === null) {
      throw new ORPCError("BAD_REQUEST", {
        message: "This app doesn't serve a website, so there's nothing to put online",
      });
    }
    let token: string | null = null;
    if (input.kind === "token") {
      if (input.token) token = this.opts.secrets.encrypt(input.token);
      else if (existing?.kind === "token" && existing.token) token = existing.token;
      else
        throw new ORPCError("BAD_REQUEST", {
          message: "Paste the tunnel token from your Cloudflare dashboard",
        });
    }
    const at = this.#now();
    const row: TunnelRow = {
      id: existing?.id ?? uuidv7(),
      workspaceId: caller.workspaceId,
      serviceId: service.id,
      kind: input.kind,
      token,
      hostname: input.kind === "token" ? (input.hostname ?? existing?.hostname ?? null) : null,
      enabled: input.autoStart,
      createdAt: existing?.createdAt ?? at,
      updatedAt: at,
    };
    await this.opts.ctx.store.tx((db) => this.#q.saveTunnel(db, row));
    await this.opts.ctx.audit(caller, "tunnel.started", service.id, {
      kind: row.kind,
      hostname: row.hostname,
    });
    await this.#stopLive(service.id);
    this.#launch(service, row);
    return this.#status(row, this.#live.get(service.id));
  }

  async stop(caller: Caller, serviceId: string): Promise<TunnelStatus> {
    const service = await this.opts.ctx.service(caller, serviceId);
    await this.opts.ctx.store.run((db) =>
      this.#q.setTunnelEnabled(db, caller.workspaceId, service.id, false, this.#now()),
    );
    await this.#stopLive(service.id);
    this.#live.delete(service.id);
    this.#emit(service, "off");
    await this.opts.ctx.audit(caller, "tunnel.stopped", service.id);
    return this.#status(await this.#row(caller.workspaceId, service.id), undefined);
  }

  async remove(caller: Caller, serviceId: string): Promise<TunnelStatus> {
    const service = await this.opts.ctx.service(caller, serviceId);
    await this.#stopLive(service.id);
    this.#live.delete(service.id);
    await this.opts.ctx.store.run((db) => this.#q.deleteTunnel(db, caller.workspaceId, service.id));
    this.#emit(service, "off");
    await this.opts.ctx.audit(caller, "tunnel.removed", service.id);
    return this.#status(undefined, undefined);
  }

  #launch(service: ServiceRow, row: TunnelRow) {
    const live: Live = this.#live.get(service.id) ?? {
      state: "installing",
      publicUrl: null,
      error: null,
      logs: [],
      stopping: false,
      restarts: 0,
    };
    Object.assign(live, { state: "installing", publicUrl: null, error: null, stopping: false });
    this.#live.set(service.id, live);
    this.#emit(service, "installing");
    const set = (state: State) => {
      if (live.state === state) return;
      live.state = state;
      this.#emit(service, state);
    };
    const note = (line: string) => {
      live.logs.push(line);
      if (live.logs.length > MAX_LOG_LINES * 2)
        live.logs.splice(0, live.logs.length - MAX_LOG_LINES);
    };

    void this.opts.cloudflared
      .ensure(note)
      .then((executable) => {
        if (live.stopping) return;
        set("starting");
        const args =
          row.kind === "quick"
            ? [
                "tunnel",
                "--no-autoupdate",
                "--config",
                this.opts.cloudflared.quickConfig(),
                "--url",
                `http://127.0.0.1:${service.port}`,
              ]
            : ["tunnel", "--no-autoupdate", "run"];
        const env = { ...process.env };
        // The token goes in the environment, not the arguments, so other users can't read it.
        if (row.kind === "token" && row.token)
          env.TUNNEL_TOKEN = this.opts.secrets.decrypt(row.token);
        const child = spawn(executable, args, {
          env,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        live.child = child;
        const onLine = (line: string) => {
          if (!line.trim()) return;
          note(line.replace(/eyJ[A-Za-z0-9_-]{20,}/g, "••••••"));
          const url = row.kind === "quick" ? QUICK_URL.exec(line)?.[0] : undefined;
          if (url) live.publicUrl = url;
          if (CONNECTED.test(line)) {
            set("online");
            live.restarts = 0;
            if (row.kind === "token" && row.hostname) live.publicUrl = `https://${row.hostname}`;
          }
        };
        for (const stream of [child.stdout, child.stderr]) {
          let partial = "";
          stream.setEncoding("utf8");
          stream.on("data", (chunk: string) => {
            const lines = (partial + chunk).split(/\r?\n/);
            partial = lines.pop() ?? "";
            lines.forEach(onLine);
          });
        }
        child.on("error", (error) => {
          set("failed");
          live.error = `Couldn't run cloudflared: ${error.message}`;
        });
        child.on("close", (code) => {
          if (live.child !== child) return;
          live.child = undefined;
          if (live.stopping) return;
          set("failed");
          live.publicUrl = null;
          const last = [...live.logs].reverse().find((l) => /ERR|error|failed/i.test(l));
          live.error = `cloudflared stopped (code ${code ?? "?"})${last ? `: ${last}` : ""}`;
          if (live.restarts < MAX_RESTARTS) {
            live.restarts++;
            const delay = 2000 * 2 ** (live.restarts - 1);
            note(`Trying again in ${Math.round(delay / 1000)}s`);
            setTimeout(() => {
              if (!live.stopping && this.#live.get(service.id) === live) this.#launch(service, row);
            }, delay).unref();
          }
        });
      })
      .catch((error: unknown) => {
        set("failed");
        live.error = error instanceof Error ? error.message : String(error);
      });
  }

  async #stopLive(serviceId: string) {
    const live = this.#live.get(serviceId);
    if (!live) return;
    live.stopping = true;
    stopProcess(live.child);
    live.child = undefined;
    live.state = "off";
    live.publicUrl = null;
  }

  /** Start the tunnels that were on when the daemon last ran. */
  async resume(workspaceId: string): Promise<void> {
    const rows = await this.opts.ctx.store.run((db) => this.#q.listTunnels(db, workspaceId));
    for (const row of rows.filter((r) => r.enabled)) {
      const service = await this.opts.ctx.store.run((db) =>
        this.#q.getService(db, workspaceId, row.serviceId),
      );
      if (service) {
        this.#log.log(`Starting the tunnel for ${service.id}`);
        this.#launch(service, row);
      }
    }
  }

  forget(serviceIds: readonly string[]): void {
    for (const id of serviceIds) {
      void this.#stopLive(id);
      this.#live.delete(id);
    }
  }

  shutdown(): void {
    for (const id of [...this.#live.keys()]) void this.#stopLive(id);
  }
}
