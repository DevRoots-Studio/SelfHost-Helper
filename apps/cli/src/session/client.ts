/**
 * Authenticated CLI session manager: handles local pipes, remote TLS-pinned daemons,
 * single-flight refresh token rotation (ADR-0008), and seamless local owner sign-in (ADR-0039).
 */
import { randomUUID } from "node:crypto";
import os from "node:os";
import type { DaemonClient } from "@selfhost/client-sdk";
import {
  createLocalDaemonClient,
  createRemoteDaemonClient,
  defaultLocalPipePath,
} from "@selfhost/client-sdk/node";
import { inviteLinkUrl, parseInviteLink, type SessionOutput } from "@selfhost/contracts";
import { UsageError } from "../core/args.js";
import { CliVault, type SavedWorkspace } from "./vault.js";

const EARLY_REFRESH_MS = 60_000;

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export interface TransportFactory {
  createLocal(pipePath?: string, accessToken?: string): DaemonClient;
  createRemote(url: string, fingerprint?: string, accessToken?: string): DaemonClient;
  defaultPipePath(): string;
}

export const defaultTransportFactory: TransportFactory = {
  createLocal(pipePath, accessToken) {
    return createLocalDaemonClient(
      pipePath,
      accessToken ? { headers: () => ({ authorization: `Bearer ${accessToken}` }) } : {},
    );
  },
  createRemote(url, fingerprint, accessToken) {
    return createRemoteDaemonClient(
      url,
      fingerprint,
      accessToken ? { headers: () => ({ authorization: `Bearer ${accessToken}` }) } : {},
    );
  },
  defaultPipePath: defaultLocalPipePath,
};

function errorCode(error: unknown): string | undefined {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const code = typeof e?.code === "string" ? e.code : e?.cause?.code;
  return typeof code === "string" ? code : undefined;
}

function defaultDeviceInfo(deviceName?: string): { name: string; platform: string } {
  const host = os.hostname().replace(/\.local$/i, "") || "cli";
  return {
    name: deviceName?.trim() || `${host} (CLI)`,
    platform: process.platform,
  };
}

function normalizeWorkspaceLabel(name: string): string {
  const plain = name.trim().replace(/\.local$/i, "");
  return plain.length > 60 ? `${plain.slice(0, 59).trimEnd()}…` : plain;
}

function normalizeRemoteUrl(address: string): string {
  const trimmed = address.trim().replace(/\/+$/, "");
  if (trimmed.startsWith("https://")) return trimmed;
  if (trimmed.startsWith("http://")) {
    throw new UsageError("Remote workspaces require https:// (pinned TLS).");
  }
  return `https://${trimmed}`;
}

/** Single-flight token manager for one CLI workspace session. */
class CliTokenSession {
  #access: { token: string; expiresAt: number } | undefined;
  #refreshing: Promise<string> | undefined;

  constructor(
    private refreshToken: string,
    private readonly createClient: (accessToken?: string) => DaemonClient,
    private readonly onRotate: (nextRefreshToken: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  seed(session: SessionOutput): void {
    this.refreshToken = session.refreshToken;
    this.#access = { token: session.accessToken, expiresAt: session.accessTokenExpiresAt };
  }

  async accessToken(): Promise<string> {
    if (this.#access && this.#access.expiresAt - EARLY_REFRESH_MS > this.now()) {
      return this.#access.token;
    }
    return this.#refresh();
  }

  async call<T>(invoke: (client: DaemonClient) => Promise<T>): Promise<T> {
    const token = await this.accessToken();
    try {
      return await invoke(this.createClient(token));
    } catch (error) {
      if (errorCode(error) !== "UNAUTHORIZED") throw error;
      if (this.#access?.token === token) this.#access = undefined;
      return await invoke(this.createClient(await this.accessToken()));
    }
  }

  #refresh(): Promise<string> {
    if (!this.#refreshing) {
      const pending = this.#rotate();
      this.#refreshing = pending;
      pending.then(
        () => {
          if (this.#refreshing === pending) this.#refreshing = undefined;
        },
        () => {
          if (this.#refreshing === pending) this.#refreshing = undefined;
        },
      );
    }
    return this.#refreshing;
  }

  async #rotate(): Promise<string> {
    const session = await this.createClient().auth.refresh({ refreshToken: this.refreshToken });
    this.refreshToken = session.refreshToken;
    this.onRotate(session.refreshToken);
    this.#access = { token: session.accessToken, expiresAt: session.accessTokenExpiresAt };
    return session.accessToken;
  }
}

/**
 * Wrap an authenticated session as a transparent `DaemonClient` proxy so every command calls
 * `client.<router>.<procedure>(input)` normally while tokens refresh and recover automatically.
 */
function createSessionProxy(
  run: <T>(invoke: (client: DaemonClient) => Promise<T>) => Promise<T>,
): DaemonClient {
  const makeProxy = (path: string[]): unknown =>
    new Proxy(() => undefined, {
      get(_target, prop) {
        if (typeof prop !== "string" || prop === "then") return undefined;
        return makeProxy([...path, prop]);
      },
      apply(_target, _thisArg, args) {
        return run((client) => {
          let cursor: unknown = client;
          for (const segment of path) {
            cursor = (cursor as Record<string, unknown>)[segment];
          }
          return (cursor as (...callArgs: unknown[]) => Promise<unknown>)(...args);
        });
      },
    });
  return makeProxy([]) as DaemonClient;
}

export interface SessionTarget {
  workspace?: string;
  pipe?: string;
}

export class CliSessionManager {
  readonly #sessions = new Map<string, CliTokenSession>();

  constructor(
    readonly vault: CliVault,
    private readonly transport: TransportFactory = defaultTransportFactory,
    private readonly now: () => number = Date.now,
  ) {}

  async init(): Promise<void> {
    await this.vault.load();
  }

  /** Unauthenticated client for local/public calls (`status`, `pair`, `tools`). */
  async publicClient(target: SessionTarget = {}): Promise<DaemonClient> {
    await this.init();
    if (target.pipe) return this.transport.createLocal(target.pipe);
    if (target.workspace) {
      const ws = this.#requireWorkspace(target.workspace);
      return this.#createRawClient(ws);
    }
    const active = this.vault.active();
    if (active && active.kind === "remote") {
      return this.#createRawClient(active);
    }
    return this.transport.createLocal(active?.endpoint ?? this.transport.defaultPipePath());
  }

  /** Resolve the target workspace (or auto-sign-in to the local daemon). */
  async resolveTarget(target: SessionTarget = {}): Promise<{
    workspace: SavedWorkspace | null;
    client: DaemonClient;
  }> {
    await this.init();

    // Explicit `--pipe` bypasses saved workspaces and talks directly to that local daemon.
    if (target.pipe) {
      const session = await this.#ephemeralLocalSession(target.pipe);
      return {
        workspace: null,
        client: createSessionProxy((invoke) => session.call(invoke)),
      };
    }

    let ws: SavedWorkspace | undefined;
    if (target.workspace) {
      ws = this.#requireWorkspace(target.workspace);
    } else {
      ws = this.vault.active();
      if (!ws) {
        ws = await this.#autoSignInLocal();
      }
    }

    const activeWs = ws;
    const client = createSessionProxy(async (invoke) => {
      const session = await this.#sessionFor(activeWs);
      try {
        return await session.call(invoke);
      } catch (error) {
        if (errorCode(error) === "UNAUTHORIZED" && activeWs.kind === "local") {
          this.#sessions.delete(activeWs.id);
          const recovered = await this.#reSignInLocal(activeWs);
          return recovered.call(invoke);
        }
        if (errorCode(error) === "UNAUTHORIZED") {
          throw new AuthError(
            `Your session for "${activeWs.label}" is no longer valid. Join the workspace again.`,
          );
        }
        throw error;
      }
    });

    return { workspace: activeWs, client };
  }

  /** Claim an unclaimed local daemon or sign in locally as its owner (ADR-0039). */
  async loginLocal(opts: {
    displayName?: string;
    label?: string;
    pipe?: string;
    deviceName?: string;
  }): Promise<{ workspace: SavedWorkspace; claimed: boolean }> {
    await this.init();
    const endpoint = opts.pipe ?? this.transport.defaultPipePath();
    const raw = this.transport.createLocal(endpoint);
    const status = await raw.auth.setupStatus();
    const device = defaultDeviceInfo(opts.deviceName);

    let session: SessionOutput;
    let claimed = false;

    if (!status.ownerClaimed) {
      if (!status.setupCode) {
        throw new AuthError("This daemon has no setup code available.");
      }
      const displayName = opts.displayName?.trim() || os.userInfo().username || "Owner";
      session = await raw.auth.redeemSetup({
        code: status.setupCode,
        displayName,
        device,
      });
      claimed = true;
    } else {
      const existingLocal = this.vault
        .list()
        .find((w) => w.kind === "local" && w.endpoint === endpoint);
      session = await raw.auth.signInLocally({
        ...(existingLocal ? { deviceId: existingLocal.deviceId } : {}),
        device,
      });
    }

    // Remove stale local entries pointing to the same endpoint.
    for (const old of this.vault
      .list()
      .filter((w) => w.kind === "local" && w.endpoint === endpoint)) {
      this.vault.remove(old.id);
      this.#sessions.delete(old.id);
    }

    const label = opts.label?.trim() || "This computer";
    const workspace: SavedWorkspace = {
      id: randomUUID(),
      label,
      ...(opts.label?.trim() ? { customLabel: true } : {}),
      kind: "local",
      endpoint,
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    this.vault.save(workspace, session.refreshToken, { activate: true });
    const tokenSession = this.#makeTokenSession(workspace, session.refreshToken);
    tokenSession.seed(session);
    this.#sessions.set(workspace.id, tokenSession);
    return { workspace, claimed };
  }

  /** Pair as owner of a remote daemon using its setup code + pinned TLS fingerprint. */
  async loginRemoteOwner(opts: {
    address: string;
    fingerprint: string;
    code: string;
    displayName: string;
    label?: string;
    deviceName?: string;
  }): Promise<SavedWorkspace> {
    await this.init();
    const endpoint = normalizeRemoteUrl(opts.address);
    const raw = this.transport.createRemote(endpoint, opts.fingerprint);
    const session = await raw.auth.redeemSetup({
      code: opts.code,
      displayName: opts.displayName.trim(),
      device: defaultDeviceInfo(opts.deviceName),
    });
    return this.#saveRemoteSession(session, endpoint, opts.fingerprint, opts.address, opts.label);
  }

  /** Join a remote workspace using a `selfhost://join?…` or `https://…/join?…` link, or manual fields. */
  async joinRemote(opts: {
    link?: string;
    address?: string;
    fingerprint?: string;
    code?: string;
    displayName: string;
    label?: string;
    deviceName?: string;
  }): Promise<SavedWorkspace> {
    await this.init();
    let endpoint: string;
    let fingerprint: string | undefined;
    let code: string;
    let fallbackLabel: string;

    if (opts.link) {
      const normalized = opts.link.trim().replace(/^selfhost:\/\/join\/\?/i, "selfhost://join?");
      const invite = parseInviteLink(normalized);
      if (!invite) {
        throw new UsageError(
          'Invalid invite link. Expected a "selfhost://join?…" or "https://…/join?…" invite link.',
        );
      }
      endpoint = inviteLinkUrl(invite);
      fingerprint = invite.fingerprint;
      code = invite.code;
      fallbackLabel = invite.address.replace(/:\d+$/, "");
    } else {
      if (!opts.address || !opts.code) {
        throw new UsageError(
          "Provide an invite link, or --address and --code (plus --fingerprint for direct self-signed TLS).",
        );
      }
      endpoint = normalizeRemoteUrl(opts.address);
      fingerprint = opts.fingerprint?.trim() || undefined;
      code = opts.code.trim();
      fallbackLabel = opts.address.replace(/^https?:\/\//, "").replace(/:\d+$/, "");
    }

    const raw = this.transport.createRemote(endpoint, fingerprint);
    const session = await raw.invites.redeem({
      code,
      displayName: opts.displayName.trim(),
      device: defaultDeviceInfo(opts.deviceName),
    });

    return this.#saveRemoteSession(session, endpoint, fingerprint, fallbackLabel, opts.label);
  }

  async #saveRemoteSession(
    session: SessionOutput,
    endpoint: string,
    fingerprint: string | undefined,
    fallbackLabel: string,
    customLabel?: string,
  ): Promise<SavedWorkspace> {
    for (const old of this.vault
      .list()
      .filter((w) => w.kind === "remote" && w.workspaceId === session.workspaceId)) {
      this.vault.remove(old.id);
      this.#sessions.delete(old.id);
    }

    let label = customLabel?.trim() || fallbackLabel;
    if (!customLabel?.trim()) {
      try {
        const who = await this.transport
          .createRemote(endpoint, fingerprint, session.accessToken)
          .auth.whoami();
        const normalized = normalizeWorkspaceLabel(who.workspaceName);
        if (normalized) label = normalized;
      } catch {
        // Non-fatal: keep fallback address label.
      }
    }

    const workspace: SavedWorkspace = {
      id: randomUUID(),
      label,
      ...(customLabel?.trim() ? { customLabel: true } : {}),
      kind: "remote",
      endpoint,
      ...(fingerprint ? { fingerprint } : {}),
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    this.vault.save(workspace, session.refreshToken, { activate: true });
    const tokenSession = this.#makeTokenSession(workspace, session.refreshToken);
    tokenSession.seed(session);
    this.#sessions.set(workspace.id, tokenSession);
    return workspace;
  }

  #requireWorkspace(query: string): SavedWorkspace {
    const ws = this.vault.find(query);
    if (!ws) {
      throw new UsageError(
        `Workspace "${query}" was not found. Run "selfhost workspace list" to see saved workspaces.`,
      );
    }
    return ws;
  }

  #createRawClient(ws: SavedWorkspace, accessToken?: string): DaemonClient {
    if (ws.kind === "local") return this.transport.createLocal(ws.endpoint, accessToken);
    // Remote workspaces either pin a self-signed key (`fingerprint`) or use CA-verified HTTPS (tunnels).
    return this.transport.createRemote(ws.endpoint, ws.fingerprint, accessToken);
  }

  #makeTokenSession(ws: SavedWorkspace, refreshToken: string): CliTokenSession {
    return new CliTokenSession(
      refreshToken,
      (token) => this.#createRawClient(ws, token),
      (next) => this.vault.rotate(ws.id, next),
      this.now,
    );
  }

  async #sessionFor(ws: SavedWorkspace): Promise<CliTokenSession> {
    const existing = this.#sessions.get(ws.id);
    if (existing) return existing;
    const refreshToken = this.vault.refreshToken(ws.id);
    if (refreshToken) {
      const session = this.#makeTokenSession(ws, refreshToken);
      this.#sessions.set(ws.id, session);
      return session;
    }
    if (ws.kind === "local") return this.#reSignInLocal(ws);
    throw new AuthError(
      `No saved token for "${ws.label}". Run "selfhost join <invite-link>" to reconnect.`,
    );
  }

  async #autoSignInLocal(): Promise<SavedWorkspace> {
    const endpoint = this.transport.defaultPipePath();
    const raw = this.transport.createLocal(endpoint);
    const status = await raw.auth.setupStatus();
    if (!status.ownerClaimed) {
      throw new AuthError(
        'This local daemon has no owner yet. Run "selfhost login --name <your-name>" to claim it.',
      );
    }
    const { workspace } = await this.loginLocal({ pipe: endpoint });
    return workspace;
  }

  async #reSignInLocal(ws: SavedWorkspace): Promise<CliTokenSession> {
    const raw = this.transport.createLocal(ws.endpoint);
    const session = await raw.auth.signInLocally({
      deviceId: ws.deviceId,
      device: defaultDeviceInfo(),
    });
    const updated: SavedWorkspace = {
      ...ws,
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    this.vault.save(updated, session.refreshToken);
    const tokenSession = this.#makeTokenSession(updated, session.refreshToken);
    tokenSession.seed(session);
    this.#sessions.set(updated.id, tokenSession);
    return tokenSession;
  }

  async #ephemeralLocalSession(pipePath: string): Promise<CliTokenSession> {
    const raw = this.transport.createLocal(pipePath);
    const status = await raw.auth.setupStatus();
    if (!status.ownerClaimed) {
      throw new AuthError(
        `Daemon at ${pipePath} has no owner yet. Run "selfhost login --pipe ${pipePath} --name <your-name>" first.`,
      );
    }
    const session = await raw.auth.signInLocally({ device: defaultDeviceInfo() });
    const tokenSession = new CliTokenSession(
      session.refreshToken,
      (token) => this.transport.createLocal(pipePath, token),
      () => undefined,
      this.now,
    );
    tokenSession.seed(session);
    return tokenSession;
  }
}
