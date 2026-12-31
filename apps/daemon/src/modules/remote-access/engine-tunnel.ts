import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import type { ResolvedSubdomains, RemoteTunnelState } from "@selfhost/contracts";
import type { SecretBox } from "../../core/secrets/secret-box.js";
import { resolveSpawnCommand, type Cloudflared } from "../workbench/tunnels/cloudflared.js";
import { edgeSignal, isRejectedToken } from "./tunnel-log.js";

const QUICK_URL = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;
const MAX_LOG_LINES = 80;
/** The longest wait between two tries, once cloudflared keeps stopping. */
const MAX_RETRY_MS = 60_000;

export interface EngineTunnelLive {
  state: RemoteTunnelState;
  quickUrl: string | null;
  error: string | null;
  logs: string[];
}

export interface EngineTunnelStartOptions {
  mode: "quick" | "token";
  /** Local loopback HTTPS origin (e.g. `https://127.0.0.1:7443`). */
  originUrl: string;
  encryptedToken?: string | null;
  subdomains?: ResolvedSubdomains | null;
}

function stopProcess(child: ChildProcess | undefined): void {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
  } else {
    child.kill("SIGTERM");
  }
}

/**
 * Runs `cloudflared` for the engine itself (ADR-0020, ADR-0060). Always forwards to the daemon's
 * local TLS listener so every tunneled request counts as `network` transport (never `local`).
 */
export class EngineTunnel {
  #state: RemoteTunnelState = "off";
  #quickUrl: string | null = null;
  #error: string | null = null;
  readonly #logs: string[] = [];
  #child: ChildProcess | undefined;
  #stopping = false;
  #restarts = 0;
  #generation = 0;
  #retryTimer: NodeJS.Timeout | undefined;
  /** cloudflared's connections to Cloudflare that are up right now. */
  readonly #edge = new Set<string>();
  #tokenRejected = false;

  constructor(
    private readonly opts: {
      cloudflared: Cloudflared;
      secrets: SecretBox;
      onStateChange?: (state: RemoteTunnelState) => void;
      /** The first wait before starting a stopped cloudflared again; doubles up to a minute. */
      retryMs?: number;
    },
  ) {}

  status(): EngineTunnelLive {
    return {
      state: this.#state,
      quickUrl: this.#quickUrl,
      error: this.#error,
      logs: this.#logs.slice(-MAX_LOG_LINES),
    };
  }

  start(input: EngineTunnelStartOptions): void {
    this.stop();
    const generation = ++this.#generation;
    this.#stopping = false;
    this.#restarts = 0;
    this.#logs.length = 0;
    this.#launch(input, generation);
  }

  stop(): void {
    this.#generation++;
    this.#stopping = true;
    if (this.#retryTimer) {
      clearTimeout(this.#retryTimer);
      this.#retryTimer = undefined;
    }
    stopProcess(this.#child);
    this.#child = undefined;
    this.#edge.clear();
    this.#quickUrl = null;
    this.#error = null;
    this.#setState("off");
  }

  /**
   * It stopped, or never started: try again, forever. This tunnel may be the only way back in to
   * a computer that was offline for an hour, so giving up isn't an option. Only a token
   * Cloudflare refuses is final.
   */
  #retry(input: EngineTunnelStartOptions, generation: number): void {
    if (this.#tokenRejected) return;
    const delay = Math.min((this.opts.retryMs ?? 2000) * 2 ** this.#restarts, MAX_RETRY_MS);
    this.#restarts = Math.min(this.#restarts + 1, 10);
    this.#note(`Trying again in ${Math.ceil(delay / 1000)}s`);
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      if (!this.#stopping && this.#generation === generation) this.#launch(input, generation);
    }, delay);
    this.#retryTimer.unref();
  }

  /** Online means Cloudflare can reach us, which cloudflared running doesn't. */
  #onEdge(line: string): void {
    const signal = edgeSignal(line);
    if (!signal) return;
    if (signal.kind === "up") {
      this.#edge.add(signal.index);
      this.#restarts = 0;
      this.#tokenRejected = false;
      this.#error = null;
      this.#setState("online");
      return;
    }
    this.#edge.delete(signal.index);
    if (this.#edge.size === 0 && this.#state === "online") {
      this.#error = "Lost the connection to Cloudflare. Reconnecting…";
      this.#setState("starting");
    }
  }

  #setState(next: RemoteTunnelState): void {
    if (this.#state === next) return;
    this.#state = next;
    this.opts.onStateChange?.(next);
  }

  #note(line: string): void {
    this.#logs.push(line);
    if (this.#logs.length > MAX_LOG_LINES * 2) {
      this.#logs.splice(0, this.#logs.length - MAX_LOG_LINES);
    }
  }

  #launch(input: EngineTunnelStartOptions, generation: number): void {
    this.#quickUrl = null;
    this.#error = null;
    this.#edge.clear();
    this.#tokenRejected = false;
    this.#setState("installing");

    void this.opts.cloudflared
      .ensure((line) => {
        if (this.#generation === generation) this.#note(line);
      })
      .then((executable) => {
        if (this.#stopping || this.#generation !== generation) return;
        this.#setState("starting");

        const tokenHostnames = input.subdomains
          ? [
              input.subdomains.api,
              input.subdomains.join,
              input.subdomains.hooks,
              input.subdomains.status,
            ]
          : [];
        const args =
          input.mode === "quick"
            ? [
                "tunnel",
                "--no-autoupdate",
                "--config",
                this.opts.cloudflared.quickConfig(),
                "--url",
                input.originUrl,
                "--no-tls-verify",
              ]
            : [
                "tunnel",
                "--no-autoupdate",
                "--config",
                this.opts.cloudflared.engineConfig(input.originUrl, tokenHostnames),
                "run",
              ];

        const env = { ...process.env };
        // Its log is read for the tunnel's state, so it has to be the plain one.
        delete env.TUNNEL_LOG_OUTPUT;
        delete env.TUNNEL_MANAGEMENT_OUTPUT;
        // Keep the tunnel token in the environment so other local users cannot read it from argv.
        if (input.mode === "token" && input.encryptedToken) {
          env.TUNNEL_TOKEN = this.opts.secrets.decrypt(input.encryptedToken);
        }

        const spec = resolveSpawnCommand(executable, args);
        const child = spawn(spec.command, spec.args, {
          env,
          shell: false,
          windowsHide: true,
          windowsVerbatimArguments: spec.verbatim,
          stdio: ["ignore", "pipe", "pipe"],
        });
        this.#child = child;

        const onLine = (line: string) => {
          if (this.#generation !== generation || !line.trim()) return;
          this.#note(line.replace(/eyJ[A-Za-z0-9_-]{20,}/g, "••••••"));
          if (input.mode === "quick") {
            const url = QUICK_URL.exec(line)?.[0];
            if (url) this.#quickUrl = url.toLowerCase();
          }
          if (isRejectedToken(line)) this.#tokenRejected = true;
          this.#onEdge(line);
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
          if (this.#generation !== generation) return;
          this.#error = `Couldn't run cloudflared: ${error.message}`;
          this.#setState("failed");
        });

        child.on("close", (code) => {
          if (this.#child !== child || this.#generation !== generation) return;
          this.#child = undefined;
          this.#edge.clear();
          if (this.#stopping) return;
          this.#quickUrl = null;
          const last = [...this.#logs].reverse().find((l) => /ERR|error|failed/i.test(l));
          this.#error = this.#tokenRejected
            ? "Cloudflare didn't accept this tunnel's token. Copy it again from the Cloudflare dashboard."
            : `cloudflared stopped (code ${code ?? "?"})${last ? `: ${last}` : ""}`;
          this.#setState("failed");
          this.#retry(input, generation);
        });
      })
      .catch((error: unknown) => {
        if (this.#generation !== generation) return;
        this.#error = error instanceof Error ? error.message : String(error);
        this.#setState("failed");
        // Usually its download, on a computer that isn't online yet.
        this.#retry(input, generation);
      });
  }
}
