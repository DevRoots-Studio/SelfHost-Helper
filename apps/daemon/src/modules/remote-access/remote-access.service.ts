import type { IncomingHttpHeaders } from "node:http";
import os from "node:os";
import { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import {
  SUBDOMAIN_ROLES,
  parseWorkspaceDomain,
  resolveSubdomains,
  type InviteLink,
  type RemoteAccess,
  type RemoteTunnelStatus,
  type ResolvedSubdomains,
  type SubdomainOverrides,
  type SubdomainPrefixes,
  type SubdomainPrefixesPatch,
  type WorkspaceDomainsSummary,
} from "@selfhost/contracts";
import { identityQueries, uuidv7, type Store } from "@selfhost/db";
import type { DaemonConfig } from "../../core/config.js";
import type { EventBus } from "../../core/events/event-bus.js";
import type { SecretBox } from "../../core/secrets/secret-box.js";
import { loadOrCreateTlsIdentity, type TlsIdentity } from "../../core/tls/certificate.js";
import type { Caller } from "../../gateway/access.js";
import { clientAddress, isLoopback } from "../../gateway/client-address.js";
import type { EngineTunnel } from "./engine-tunnel.js";
import type { RemoteListener } from "./remote-listener.js";

interface TunnelSettings {
  mode: "off" | "quick" | "token";
  /** Encrypted via SecretBox. Never returned to clients. */
  token?: string | null;
  baseDomain?: string | null;
  prefixes?: Partial<SubdomainPrefixes>;
  overrides?: SubdomainOverrides;
  appHostPattern?: string | null;
  autoStart: boolean;
}

interface Settings {
  enabled: boolean;
  host: string;
  port: number;
  tunnel?: TunnelSettings;
}

const DEFAULTS: Settings = { enabled: false, host: "0.0.0.0", port: 7443 };
const DEFAULT_TUNNEL: TunnelSettings = { mode: "off", autoStart: false };
/** Lets the answer to a domain change out before the tunnel it may travel through restarts. */
const RESTART_DELAY_MS = 1000;

interface StartTunnelInput {
  mode: "quick" | "token";
  token?: string;
  baseDomain?: string;
  prefixes?: SubdomainPrefixesPatch;
  overrides?: SubdomainOverrides;
  appHostPattern?: string | null;
  autoStart: boolean;
}

interface UpdateSubdomainsInput {
  baseDomain: string | null;
  prefixes?: SubdomainPrefixesPatch;
  overrides?: SubdomainOverrides;
  appHostPattern?: string | null;
}

export interface InviteTarget {
  transport: "tunnel" | "direct";
  /** API host (`api.<domain>`, `<quick>.trycloudflare.com`, or `host:port`). */
  address: string;
  /** Clickable HTTPS origin for invite handoff pages (`https://join.<domain>` or quick URL). */
  joinOrigin?: string;
  /** SPKI key fingerprint for direct self-signed TLS; omitted for CA-verified tunnels. */
  fingerprint?: string;
}

/**
 * Turning remote access and the engine Cloudflare Tunnel on and off, managing purpose-built
 * subdomains, and keeping listeners aligned with saved workspace settings (ADR-0010, ADR-0060).
 */
export class RemoteAccessService {
  readonly #log = new Logger("RemoteAccess");
  #identity: TlsIdentity | undefined;
  #error: string | null = null;
  #boundPort: number | undefined;
  #boundHost: string | undefined;
  #subdomains: ResolvedSubdomains | null = null;
  #workspaceId: string | undefined;
  /** Changes run one at a time: each reads the saved settings, then writes them back whole. */
  #changes: Promise<unknown> = Promise.resolve();
  #restartTimer: NodeJS.Timeout | undefined;
  #closing = false;

  constructor(
    private readonly store: Store,
    private readonly config: Pick<DaemonConfig, "dataDir" | "remoteListen">,
    private readonly listener: RemoteListener,
    private readonly tunnel: EngineTunnel,
    private readonly secrets: SecretBox,
    private readonly events?: EventBus,
  ) {}

  /** After the local listener is up: start direct remote access and/or auto-start the tunnel. */
  resume(): Promise<void> {
    return this.#exclusive(async () => {
      const settings = await this.#settings();
      this.#syncSubdomains(settings);
      const tunnelAuto = settings.tunnel?.autoStart && settings.tunnel.mode !== "off";
      await this.#applyListener(settings, Boolean(tunnelAuto));
      if (tunnelAuto && this.#boundPort !== undefined) {
        this.#startTunnelProcess(settings);
      }
    });
  }

  async shutdown(): Promise<void> {
    clearTimeout(this.#restartTimer);
    // A change under way may still start something; stop after it.
    this.#closing = true;
    await this.#changes;
    clearTimeout(this.#restartTimer);
    this.tunnel.stop();
    await this.listener.stop();
  }

  #exclusive<T>(change: () => Promise<T>): Promise<T> {
    if (this.#closing) return Promise.reject(new Error("The engine is stopping"));
    const result = this.#changes.then(change);
    this.#changes = result.catch(() => {});
    return result;
  }

  /** Hosts the engine answers on through its tunnel right now. */
  #tunnelHosts(): string[] {
    const { state, quickUrl } = this.tunnel.status();
    if (state === "off") return [];
    const s = this.#subdomains;
    return [
      ...(quickUrl ? [new URL(quickUrl).host] : []),
      ...(s ? [s.api, s.join, s.hooks, s.status] : []),
    ];
  }

  /** Whether a request came through the engine's own tunnel: from this computer, for its hosts. */
  viaTunnel(host: string | undefined, socketAddress: string | undefined): boolean {
    if (!host || !isLoopback(socketAddress)) return false;
    return this.#tunnelHosts().includes(host.toLowerCase().replace(/:\d+$/, ""));
  }

  /** Who a request comes from, for limiting wrong codes and signatures (gateway/client-address). */
  addressOf(request: {
    headers: IncomingHttpHeaders;
    raw: { socket?: { remoteAddress?: string } };
  }): string | undefined {
    const socketAddress = request.raw.socket?.remoteAddress;
    return clientAddress({
      socketAddress,
      viaTunnel: this.viaTunnel(request.headers.host, socketAddress),
      connectingIp: request.headers["cf-connecting-ip"],
    });
  }

  /**
   * Whether an invite leads to this engine's own tunnel, the only kind that gets a join page. The
   * page only vouches for those: its address is in the link, so anyone could make one that shows
   * this workspace's name but leads elsewhere. Direct invites are `selfhost://` links.
   */
  isOwnInvite(invite: InviteLink): boolean {
    const { quickUrl } = this.tunnel.status();
    const host = invite.address.toLowerCase().replace(/:443$/, "");
    return host === this.#subdomains?.api || (!!quickUrl && host === new URL(quickUrl).host);
  }

  /** Currently configured purpose-built subdomains (used by host-isolation hook and Domains). */
  activeSubdomains(): ResolvedSubdomains | null {
    return this.#subdomains;
  }

  /**
   * Where members connect when redeeming an invite.
   * Prefers the online Cloudflare Tunnel (reachable from anywhere, CA-verified HTTPS, clickable
   * `join` subdomain) and falls back to the direct TLS listener when enabled.
   */
  async inviteTarget(): Promise<InviteTarget | undefined> {
    const settings = await this.#settings();
    const tunnelView = this.#tunnelView(settings);
    if (tunnelView.state === "online" && tunnelView.apiUrl) {
      const apiHost = new URL(tunnelView.apiUrl).host;
      return {
        transport: "tunnel",
        address: apiHost,
        ...(tunnelView.joinUrl ? { joinOrigin: tunnelView.joinUrl } : {}),
      };
    }
    if (!settings.enabled || !this.listener.listening || this.#boundPort === undefined) {
      return undefined;
    }
    const { host } = settings;
    const name = host === "0.0.0.0" || host === "::" ? os.hostname() : host;
    const shown = name.includes(":") ? `[${name}]` : name;
    return {
      transport: "direct",
      address: `${shown}:${this.#boundPort}`,
      fingerprint: (await this.#tls()).fingerprint,
    };
  }

  /** Direct TLS fingerprint, for manual overrides targeting the direct listener. */
  async directFingerprint(): Promise<string> {
    return (await this.#tls()).fingerprint;
  }

  async get(_caller: Caller): Promise<RemoteAccess> {
    const settings = await this.#settings();
    this.#syncSubdomains(settings);
    return this.#view(settings);
  }

  /** Non-sensitive workspace domain summary for any workspace member. */
  async subdomainsSummary(_caller: Caller): Promise<WorkspaceDomainsSummary> {
    const settings = await this.#settings();
    this.#syncSubdomains(settings);
    const t = settings.tunnel ?? DEFAULT_TUNNEL;
    return {
      tunnelMode: t.mode,
      tunnelState: this.tunnel.status().state,
      subdomains: this.#subdomains,
    };
  }

  update(
    caller: Caller,
    input: { enabled: boolean; host?: string; port?: number },
  ): Promise<RemoteAccess> {
    return this.#exclusive(() => this.#update(caller, input));
  }

  async #update(
    caller: Caller,
    input: { enabled: boolean; host?: string; port?: number },
  ): Promise<RemoteAccess> {
    this.#requireOwner(caller);
    if (this.config.remoteListen) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Remote access is set by SELFHOST_REMOTE_LISTEN on this machine",
      });
    }
    const current = await this.#settings();
    const next: Settings = {
      ...current,
      enabled: input.enabled,
      ...(input.host !== undefined && { host: input.host }),
      ...(input.port !== undefined && { port: input.port }),
    };
    await this.#saveSettings(next);
    const tunnelLive = this.tunnel.status().state !== "off";
    const prevOrigin = this.#originUrl();
    await this.#applyListener(next, tunnelLive);
    const nextOrigin = this.#originUrl();
    if (tunnelLive) {
      if (!nextOrigin) {
        // Rebinding failed and left no listener: stop the tunnel instead of leaving it online
        // forwarding to a dead port.
        this.tunnel.stop();
      } else if (nextOrigin !== prevOrigin) {
        this.#startTunnelProcess(next);
      }
    }
    await this.#audit(caller, "remote_access.updated", {
      enabled: next.enabled,
      host: next.host,
      port: next.port,
    });
    this.#log.log(
      next.enabled ? `Remote access turned on at ${next.host}:${next.port}` : "Remote access off",
    );
    return this.#view(next);
  }

  startTunnel(caller: Caller, input: StartTunnelInput): Promise<RemoteAccess> {
    return this.#exclusive(() => this.#startTunnel(caller, input));
  }

  async #startTunnel(caller: Caller, input: StartTunnelInput): Promise<RemoteAccess> {
    this.#requireOwner(caller);
    const current = await this.#settings();
    const prevTunnel = current.tunnel ?? DEFAULT_TUNNEL;

    let encryptedToken: string | null = prevTunnel.token ?? null;
    if (input.mode === "token") {
      if (input.token) encryptedToken = this.secrets.encrypt(input.token);
      else if (!encryptedToken) {
        throw new ORPCError("BAD_REQUEST", {
          message: "Paste the tunnel token from your Cloudflare dashboard",
        });
      }
    }

    const parsedDomain = input.baseDomain ? parseWorkspaceDomain(input.baseDomain) : undefined;
    const baseDomain =
      input.mode === "token"
        ? (parsedDomain?.baseDomain ?? prevTunnel.baseDomain ?? null)
        : (prevTunnel.baseDomain ?? null);
    let prefixes = input.prefixes
      ? { ...prevTunnel.prefixes, ...input.prefixes }
      : prevTunnel.prefixes;
    if (
      input.mode === "token" &&
      parsedDomain?.wildcardApps &&
      input.prefixes?.apps === undefined
    ) {
      prefixes = { ...prefixes, apps: "" };
    }
    const overrides = this.#mergeOverrides(prevTunnel.overrides, input.overrides);
    const appHostPattern =
      input.appHostPattern !== undefined
        ? input.appHostPattern
        : (prevTunnel.appHostPattern ?? null);

    // Validate baseDomain + prefixes + overrides + appHostPattern before persisting.
    if (baseDomain) {
      try {
        resolveSubdomains(baseDomain, prefixes, { overrides, appHostPattern });
      } catch (error) {
        throw new ORPCError("BAD_REQUEST", {
          message: error instanceof Error ? error.message : "Invalid subdomain configuration",
        });
      }
    } else if (input.mode === "token") {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Enter a base domain (e.g. shh.example.com or *.workspace1.example.com) so SelfHost Helper can set up your subdomains",
      });
    }

    const next: Settings = {
      ...current,
      tunnel: {
        mode: input.mode,
        token: encryptedToken,
        baseDomain,
        prefixes,
        ...(overrides ? { overrides } : {}),
        appHostPattern,
        autoStart: input.autoStart,
      },
    };
    await this.#saveSettings(next);
    this.#syncSubdomains(next);

    await this.#applyListener(next, true);
    if (this.#boundPort === undefined) {
      this.tunnel.stop();
      throw new ORPCError("INTERNAL_SERVER_ERROR", {
        message: this.#error ?? "Couldn't open the local TLS listener for the tunnel",
      });
    }
    this.#startTunnelProcess(next);
    await this.#audit(caller, "remote_tunnel.started", {
      mode: input.mode,
      baseDomain,
    });
    return this.#view(next);
  }

  stopTunnel(caller: Caller): Promise<RemoteAccess> {
    return this.#exclusive(() => this.#stopTunnel(caller));
  }

  async #stopTunnel(caller: Caller): Promise<RemoteAccess> {
    this.#requireOwner(caller);
    clearTimeout(this.#restartTimer);
    const current = await this.#settings();
    const prevTunnel = current.tunnel ?? DEFAULT_TUNNEL;
    const next: Settings = {
      ...current,
      tunnel: { ...prevTunnel, autoStart: false },
    };
    await this.#saveSettings(next);
    this.tunnel.stop();
    await this.#applyListener(next, false);
    await this.#audit(caller, "remote_tunnel.stopped", {});
    return this.#view(next);
  }

  removeTunnel(caller: Caller): Promise<RemoteAccess> {
    return this.#exclusive(() => this.#removeTunnel(caller));
  }

  async #removeTunnel(caller: Caller): Promise<RemoteAccess> {
    this.#requireOwner(caller);
    clearTimeout(this.#restartTimer);
    const current = await this.#settings();
    const next: Settings = {
      ...current,
      tunnel: {
        mode: "off",
        token: null,
        baseDomain: null,
        appHostPattern: null,
        autoStart: false,
      },
    };
    await this.#saveSettings(next);
    this.#syncSubdomains(next);
    this.tunnel.stop();
    await this.#applyListener(next, false);
    await this.#audit(caller, "remote_tunnel.removed", {});
    this.notifyTunnelState("off");
    return this.#view(next);
  }

  updateSubdomains(caller: Caller, input: UpdateSubdomainsInput): Promise<RemoteAccess> {
    return this.#exclusive(() => this.#updateSubdomains(caller, input));
  }

  async #updateSubdomains(caller: Caller, input: UpdateSubdomainsInput): Promise<RemoteAccess> {
    this.#requireOwner(caller);
    const current = await this.#settings();
    const prevTunnel = current.tunnel ?? DEFAULT_TUNNEL;
    const prevHosts = this.#engineHosts();

    if (input.baseDomain === null) {
      if (prevTunnel.mode === "token" && this.tunnel.status().state !== "off") {
        throw new ORPCError("CONFLICT", {
          message: "Stop the tunnel before removing its domain: it needs one to be reachable.",
        });
      }
      const next: Settings = {
        ...current,
        tunnel: {
          ...prevTunnel,
          baseDomain: null,
          overrides: undefined,
          appHostPattern: null,
        },
      };
      await this.#saveSettings(next);
      this.#syncSubdomains(next);
      await this.#audit(caller, "remote_subdomains.updated", { baseDomain: null });
      this.notifyTunnelState(this.tunnel.status().state);
      return this.#view(next);
    }

    const parsedDomain = parseWorkspaceDomain(input.baseDomain);
    if (!parsedDomain) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "Enter a domain or wildcard like workspace1.example.com or *.workspace1.example.com",
      });
    }
    let prefixes = input.prefixes
      ? { ...prevTunnel.prefixes, ...input.prefixes }
      : prevTunnel.prefixes;
    if (parsedDomain.wildcardApps && input.prefixes?.apps === undefined) {
      prefixes = { ...prefixes, apps: "" };
    }
    const overrides = this.#mergeOverrides(prevTunnel.overrides, input.overrides);
    const appHostPattern =
      input.appHostPattern !== undefined
        ? input.appHostPattern
        : (prevTunnel.appHostPattern ?? null);

    try {
      resolveSubdomains(parsedDomain.baseDomain, prefixes, { overrides, appHostPattern });
    } catch (error) {
      throw new ORPCError("BAD_REQUEST", {
        message: error instanceof Error ? error.message : "Invalid subdomain configuration",
      });
    }

    const next: Settings = {
      ...current,
      tunnel: {
        ...prevTunnel,
        baseDomain: parsedDomain.baseDomain,
        prefixes,
        ...(overrides ? { overrides } : { overrides: undefined }),
        appHostPattern,
      },
    };
    await this.#saveSettings(next);
    this.#syncSubdomains(next);
    await this.#audit(caller, "remote_subdomains.updated", {
      baseDomain: parsedDomain.baseDomain,
      appHostPattern,
    });
    if (prevTunnel.mode === "token" && this.#engineHosts() !== prevHosts) this.#restartSoon();
    this.notifyTunnelState(this.tunnel.status().state);
    return this.#view(next);
  }

  /** The engine's own hosts, as cloudflared's routing rules list them. */
  #engineHosts(): string {
    const s = this.#subdomains;
    return s ? [s.api, s.join, s.hooks, s.status].join(" ") : "";
  }

  /**
   * cloudflared reads which hosts to route once, when it starts, so new ones need it restarted.
   * A moment later, because the owner may be making this very change through the tunnel.
   */
  #restartSoon(): void {
    if (this.tunnel.status().state === "off") return;
    clearTimeout(this.#restartTimer);
    this.#restartTimer = setTimeout(() => {
      this.#exclusive(async () => {
        if (this.tunnel.status().state === "off") return;
        this.#startTunnelProcess(await this.#settings());
      }).catch((error: unknown) => {
        this.#log.error(`Couldn't restart the tunnel for its new domains: ${String(error)}`);
      });
    }, RESTART_DELAY_MS);
    this.#restartTimer.unref();
  }

  /** Notify connected clients when the engine tunnel changes state. */
  notifyTunnelState(state: RemoteTunnelStatus["state"]): void {
    if (this.#workspaceId) {
      this.events?.emit("remoteAccess.changed", this.#workspaceId, { state });
    }
  }

  #requireOwner(caller: Caller): void {
    if (!caller.isOwner) {
      throw new ORPCError("FORBIDDEN", { message: "Only the owner can change remote access" });
    }
  }

  #originUrl(): string | null {
    if (this.#boundPort === undefined || !this.#boundHost) return null;
    if (this.#boundHost === "0.0.0.0" || this.#boundHost === "127.0.0.1") {
      return `https://127.0.0.1:${this.#boundPort}`;
    }
    if (this.#boundHost === "::" || this.#boundHost === "::1") {
      return `https://[::1]:${this.#boundPort}`;
    }
    const host = this.#boundHost.includes(":") ? `[${this.#boundHost}]` : this.#boundHost;
    return `https://${host}:${this.#boundPort}`;
  }

  #startTunnelProcess(settings: Settings): void {
    clearTimeout(this.#restartTimer);
    const tunnel = settings.tunnel;
    const originUrl = this.#originUrl();
    if (!tunnel || tunnel.mode === "off" || !originUrl) return;
    this.tunnel.start({
      mode: tunnel.mode,
      originUrl,
      encryptedToken: tunnel.token,
      subdomains: this.#subdomains,
    });
  }

  #mergeOverrides(
    prev?: SubdomainOverrides,
    patch?: SubdomainOverrides,
  ): SubdomainOverrides | undefined {
    if (!patch) return prev;
    const merged: SubdomainOverrides = { ...prev };
    for (const role of SUBDOMAIN_ROLES) {
      if (!(role in patch)) continue;
      const val = patch[role];
      if (val === null || val === "") delete merged[role];
      else if (val !== undefined) merged[role] = val;
    }
    return Object.keys(merged).length > 0 ? merged : undefined;
  }

  #syncSubdomains(settings: Settings): void {
    const t = settings.tunnel;
    if (!t?.baseDomain) {
      this.#subdomains = null;
      return;
    }
    try {
      this.#subdomains = resolveSubdomains(t.baseDomain, t.prefixes, {
        overrides: t.overrides,
        appHostPattern: t.appHostPattern,
      });
    } catch {
      this.#subdomains = null;
    }
  }

  async #settings(): Promise<Settings> {
    const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
    if (ws) this.#workspaceId = ws.id;
    const saved = (ws?.settings as { remoteAccess?: Partial<Settings> } | undefined)?.remoteAccess;
    if (this.config.remoteListen) {
      return {
        ...DEFAULTS,
        ...saved,
        enabled: true,
        ...this.config.remoteListen,
      };
    }
    return { ...DEFAULTS, ...saved };
  }

  async #saveSettings(next: Settings): Promise<void> {
    await this.store.tx(async (db) => {
      const q = identityQueries(this.store.t);
      const ws = await q.getWorkspace(db);
      if (!ws) throw new ORPCError("NOT_FOUND", { message: "Workspace not set up" });
      this.#workspaceId = ws.id;
      await q.setWorkspaceSettings(db, ws.id, { ...ws.settings, remoteAccess: next });
    });
  }

  async #audit(caller: Caller, action: string, metadata: Record<string, unknown>): Promise<void> {
    await this.store.run((db) =>
      identityQueries(this.store.t).appendAudit(db, {
        id: uuidv7(),
        workspaceId: caller.workspaceId,
        actorUserId: caller.userId,
        actorDeviceId: caller.deviceId,
        action,
        target: null,
        metadata,
        at: Date.now(),
      }),
    );
  }

  async #applyListener(settings: Settings, needLoopbackForTunnel: boolean): Promise<void> {
    if (!settings.enabled && !needLoopbackForTunnel) {
      await this.listener.stop();
      this.#error = null;
      this.#boundPort = undefined;
      this.#boundHost = undefined;
      return;
    }

    // Direct remote access binds to the configured host; tunnel-only binds strictly to loopback
    // so the engine stays unreachable on LAN while still enforcing TLS + `network` transport.
    const desiredHost = settings.enabled ? settings.host : "127.0.0.1";
    const desiredPort = settings.port;

    // Avoid bouncing the TLS listener if it's already listening on the exact desired address.
    if (
      this.listener.listening &&
      this.#boundHost === desiredHost &&
      (desiredPort === 0 || this.#boundPort === desiredPort)
    ) {
      return;
    }

    try {
      const identity = await this.#tls();
      const { port } = await this.listener.start(desiredHost, desiredPort, identity);
      this.#boundPort = port;
      this.#boundHost = desiredHost;
      this.#error = null;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // In tunnel-only quick mode, fall back to an ephemeral loopback port if 7443 is busy.
      if (!settings.enabled && settings.tunnel?.mode === "quick" && code === "EADDRINUSE") {
        try {
          const identity = await this.#tls();
          const { port } = await this.listener.start("127.0.0.1", 0, identity);
          this.#boundPort = port;
          this.#boundHost = "127.0.0.1";
          this.#error = null;
          return;
        } catch {
          // Fall through to report the original error.
        }
      }
      this.#boundPort = undefined;
      this.#boundHost = undefined;
      this.#error =
        code === "EADDRINUSE"
          ? `Port ${desiredPort} is already in use. Pick another port.`
          : code === "EACCES"
            ? `Not allowed to listen on port ${desiredPort}. Pick a port above 1024.`
            : error instanceof Error
              ? error.message
              : String(error);
      this.#log.error(`Couldn't start remote access: ${this.#error}`);
    }
  }

  async #tls(): Promise<TlsIdentity> {
    // Renewal is checked at most once a day; the key (and so the pin) never changes.
    if (!this.#identity || this.#identity.notAfter - Date.now() < 31 * 86_400_000) {
      this.#identity = await loadOrCreateTlsIdentity(this.config.dataDir);
    }
    return this.#identity;
  }

  #tunnelView(settings: Settings): RemoteTunnelStatus {
    const t = settings.tunnel ?? DEFAULT_TUNNEL;
    const live = this.tunnel.status();
    const subdomains = this.#subdomains;
    const configured = t.mode === "quick" || (t.mode === "token" && Boolean(t.token));

    let apiUrl: string | null = null;
    let joinUrl: string | null = null;
    let hooksUrl: string | null = null;
    let statusUrl: string | null = null;

    if (t.mode === "quick" && live.quickUrl) {
      apiUrl = live.quickUrl;
      joinUrl = live.quickUrl;
      hooksUrl = live.quickUrl;
      statusUrl = live.quickUrl;
    } else if (t.mode === "token" && subdomains) {
      apiUrl = `https://${subdomains.api}`;
      joinUrl = `https://${subdomains.join}`;
      hooksUrl = `https://${subdomains.hooks}`;
      statusUrl = `https://${subdomains.status}`;
    }

    return {
      mode: t.mode,
      configured,
      autoStart: t.autoStart,
      state: live.state,
      apiUrl,
      joinUrl,
      hooksUrl,
      statusUrl,
      subdomains,
      originUrl: this.#originUrl(),
      error: live.error,
      logs: live.logs,
    };
  }

  async #view(settings: Settings): Promise<RemoteAccess> {
    return {
      enabled: settings.enabled,
      host: settings.host,
      port: this.#boundPort ?? settings.port,
      managedByEnvironment: this.config.remoteListen !== undefined,
      listening: settings.enabled && this.listener.listening,
      fingerprint: (await this.#tls()).fingerprint,
      error: this.#error,
      tunnel: this.#tunnelView(settings),
    };
  }
}
