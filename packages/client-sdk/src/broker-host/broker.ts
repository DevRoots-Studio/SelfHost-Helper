import { ORPCError } from "@orpc/client";
import { inviteLinkUrl, parseInviteLink } from "@selfhost/contracts";
import type {
  Connection,
  ConnectionState,
  LiveEvent,
  LocalDaemonStatus,
} from "../broker/contract.js";
import type { DaemonClient } from "../daemon/client.js";
import type { ConnectionStore, SavedConnection } from "./connection-store.js";
import { resolveProcedure } from "./procedures.js";
import { DaemonSession, SessionRevokedError } from "./session.js";

export interface BrokerDeps {
  vault: ConnectionStore;
  /**
   * This user's local daemon endpoint (ADR-0010); absent on devices that never run an engine
   * themselves (phones, ADR-0061).
   */
  localEndpoint?: string;
  /** A client for a saved or prospective connection, optionally with an access token. */
  createClient(
    target: Pick<SavedConnection, "kind" | "endpoint" | "fingerprint">,
    accessToken?: string,
  ): DaemonClient;
  /** Shown to other members as this device's name. */
  deviceInfo: { name: string; platform: string };
  /** Starts the engine on this computer (ADR-0014); absent when this client can't. */
  engine?: LocalEngine;
  /** Installs the engine on this computer (ADR-0059); absent when this client can't. */
  installer?: LocalInstaller;
}

/** What the broker needs from the engine installer. */
export interface LocalInstaller {
  readonly canInstall: boolean;
  readonly installing: boolean;
  install(): Promise<void>;
}

/** What the broker needs from the engine launcher. */
export interface LocalEngine {
  readonly canStart: boolean;
  readonly starting: boolean;
  start(): Promise<void>;
}

/** What a device that can't run an engine says about its own. */
const NO_LOCAL_ENGINE: LocalDaemonStatus = {
  running: false,
  daemonVersion: null,
  ownerClaimed: null,
  connectionId: null,
  starting: false,
  canStart: false,
  canInstall: false,
  installing: false,
};

/** Android 17 lets the person keep an app away from their own network (apps/mobile). */
const LOCAL_NETWORK_DENIED = "LOCAL_NETWORK_DENIED";

const NETWORK_CODES = new Set([
  "ENOENT",
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  LOCAL_NETWORK_DENIED,
]);

/** What answers when a tunnel or a proxy is up and the engine behind it isn't. */
const isGatewayStatus = (status: unknown): boolean =>
  typeof status === "number" &&
  (status === 502 || status === 504 || (status >= 520 && status <= 530));

/** A certificate the device doesn't trust: Node's codes, and the phone app's. */
const isCertificateCode = (code: string | undefined): boolean =>
  code !== undefined &&
  /^(CERT_|ERR_TLS_CERT|UNABLE_TO_(GET|VERIFY)|DEPTH_ZERO|SELF_SIGNED)/.test(code);

const errorCode = (error: unknown): string | undefined => {
  const e = error as { code?: unknown; cause?: { code?: unknown } } | undefined;
  const code = typeof e?.code === "string" ? e.code : e?.cause?.code;
  return typeof code === "string" ? code : undefined;
};

/** Wait `ms`, or less if `signal` aborts first. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

const isNetworkError = (error: unknown): boolean =>
  NETWORK_CODES.has(errorCode(error) ?? "") ||
  isCertificateCode(errorCode(error)) ||
  isGatewayStatus((error as { status?: unknown } | null)?.status);

/** An engine that doesn't answer. Its own code where the person has something to change. */
function unreachable(error: unknown): Error {
  return errorCode(error) === LOCAL_NETWORK_DENIED
    ? localNetworkDenied()
    : new ORPCError("SERVICE_UNAVAILABLE", { message: "The daemon is not reachable" });
}

const localNetworkDenied = (): Error =>
  new ORPCError(LOCAL_NETWORK_DENIED, {
    status: 503,
    message:
      "This app may not reach devices on your network. In Android's settings, open this app's permissions and allow Nearby devices.",
  });

/** Why joining failed, in words the person joining can act on. */
function joinError(error: unknown, address: string): Error {
  if (errorCode(error) === "PIN_MISMATCH") {
    return new ORPCError("FORBIDDEN", {
      message: `The computer at ${address} isn't the one that made this invite. Ask for a new link.`,
    });
  }
  if (isCertificateCode(errorCode(error))) {
    return new ORPCError("FORBIDDEN", {
      message: `This device doesn't trust the certificate of ${address}, so nothing was sent. Check the device's date and time, or ask for a new link.`,
    });
  }
  if (errorCode(error) === LOCAL_NETWORK_DENIED) return localNetworkDenied();
  if (isNetworkError(error)) {
    // Its own code: the UI shows this message as is (SERVICE_UNAVAILABLE gets a generic one).
    return new ORPCError("ENGINE_UNREACHABLE", {
      status: 503,
      message: `Couldn't reach ${address}. Check that remote access is on there and that this device can reach it.`,
    });
  }
  return error instanceof Error ? error : new Error(String(error));
}

/**
 * A workspace name as a connection label: without the `.local` macOS adds to computer names, and
 * shortened if very long.
 */
export function workspaceLabel(name: string): string {
  const plain = name.trim().replace(/\.local$/i, "");
  return plain.length > 60 ? `${plain.slice(0, 59).trimEnd()}…` : plain;
}

/**
 * The connection broker (04-client): owns every daemon connection and its tokens. The page only
 * ever sees connection metadata and procedure results.
 */
export class Broker {
  readonly #sessions = new Map<string, DaemonSession>();
  readonly #states = new Map<string, ConnectionState>();
  /** Remote connections whose label was checked against the engine's workspace name. */
  readonly #labelsChecked = new Set<string>();
  /** Event streams, each told to reconnect at once by `wake`. */
  readonly #streams = new Set<() => void>();
  /** Local sign-ins in flight, so parallel calls share one. */
  readonly #signingIn = new Map<string, Promise<DaemonSession | undefined>>();

  constructor(private readonly deps: BrokerDeps) {}

  async init(): Promise<void> {
    await this.deps.vault.load();
    for (const connection of this.deps.vault.list()) {
      const token = this.deps.vault.refreshToken(connection.id);
      if (token) this.#sessions.set(connection.id, this.#session(connection, token));
      else this.#states.set(connection.id, "unauthorized");
    }
  }

  list(): Connection[] {
    return this.deps.vault.list().map((c) => ({
      id: c.id,
      label: c.label,
      kind: c.kind,
      workspaceId: c.workspaceId,
      userId: c.userId,
      deviceId: c.deviceId,
      state: this.#states.get(c.id) ?? "connected",
    }));
  }

  async localStatus(): Promise<LocalDaemonStatus> {
    if (this.deps.localEndpoint === undefined) return NO_LOCAL_ENGINE;
    const saved = this.deps.vault.list().find((c) => c.kind === "local");
    const client = this.deps.createClient({ kind: "local", endpoint: this.deps.localEndpoint });
    try {
      const hello = await client.system.hello();
      const setup = await client.auth.setupStatus();
      return {
        running: true,
        daemonVersion: hello.daemonVersion,
        ownerClaimed: setup.ownerClaimed,
        connectionId: saved?.id ?? null,
        starting: false,
        canStart: this.deps.engine?.canStart ?? false,
        // It answers, so there's one to use, installed or not (a developer's, say).
        canInstall: false,
        installing: false,
      };
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      return {
        running: false,
        daemonVersion: null,
        ownerClaimed: null,
        connectionId: saved?.id ?? null,
        starting: this.deps.engine?.starting ?? false,
        canStart: this.deps.engine?.canStart ?? false,
        canInstall:
          !(this.deps.engine?.canStart ?? false) && (this.deps.installer?.canInstall ?? false),
        installing: this.deps.installer?.installing ?? false,
      };
    }
  }

  /** Whether the local engine answers on its pipe. */
  async localRunning(): Promise<boolean> {
    if (this.deps.localEndpoint === undefined) return false;
    const client = this.deps.createClient({ kind: "local", endpoint: this.deps.localEndpoint });
    try {
      await client.system.hello();
      return true;
    } catch {
      return false;
    }
  }

  /** Start the engine on this computer and wait until it answers (ADR-0014). */
  async startLocal(): Promise<LocalDaemonStatus> {
    const engine = this.deps.engine;
    if (!engine?.canStart) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message:
          "This app can't start the engine here. Start it from a terminal, then check again.",
      });
    }
    try {
      await engine.start();
    } catch (error) {
      // Its own code: the UI shows this message as is (SERVICE_UNAVAILABLE gets a generic one).
      throw new ORPCError("ENGINE_START_FAILED", {
        status: 503,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return this.localStatus();
  }

  /** Install the engine on this computer, which also starts it (ADR-0059). */
  async installLocal(): Promise<LocalDaemonStatus> {
    const installer = this.deps.installer;
    if (!installer?.canInstall) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "This app can't install the engine. Download it from the releases page.",
      });
    }
    try {
      await installer.install();
    } catch (error) {
      throw new ORPCError("ENGINE_INSTALL_FAILED", {
        status: 503,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    return this.localStatus();
  }

  /** Become the owner of the local daemon without typing the setup code (04-client). */
  async claimLocal(input: { displayName: string; label?: string }): Promise<Connection> {
    const target = this.#localTarget();
    const client = this.deps.createClient(target);
    const { ownerClaimed, setupCode } = await client.auth.setupStatus();
    if (ownerClaimed || !setupCode) {
      throw new ORPCError("CONFLICT", { message: "This daemon already has an owner" });
    }
    const session = await client.auth.redeemSetup({
      code: setupCode,
      displayName: input.displayName,
      device: this.deps.deviceInfo,
    });

    // A previous local connection belonged to a daemon that has since been reset.
    for (const old of this.deps.vault.list().filter((c) => c.kind === "local")) this.remove(old.id);

    const connection: SavedConnection = {
      id: crypto.randomUUID(),
      label: input.label ?? "This computer",
      ...target,
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    await this.deps.vault.save(connection, session.refreshToken);
    const daemonSession = this.#session(connection, session.refreshToken);
    daemonSession.seed(session);
    this.#sessions.set(connection.id, daemonSession);
    this.#states.set(connection.id, "connected");
    return this.list().find((c) => c.id === connection.id)!;
  }

  /**
   * Sign the owner back in to the local daemon when this app has no saved connection to it (its
   * connections file was lost): a new owner device, over the local pipe only (ADR-0039).
   */
  async signInLocalOwner(input: { label?: string }): Promise<Connection> {
    const target = this.#localTarget();
    const client = this.deps.createClient(target);
    let session: Awaited<ReturnType<DaemonClient["auth"]["signInLocally"]>>;
    try {
      session = await client.auth.signInLocally({ device: this.deps.deviceInfo });
    } catch (error) {
      if (isNetworkError(error)) throw error;
      throw new ORPCError("CONFLICT", {
        message: "The engine on this computer didn't let you sign in. Its owner can invite you.",
      });
    }
    for (const old of this.deps.vault.list().filter((c) => c.kind === "local")) this.remove(old.id);
    const connection: SavedConnection = {
      id: crypto.randomUUID(),
      label: input.label ?? "This computer",
      ...target,
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    await this.deps.vault.save(connection, session.refreshToken);
    const daemonSession = this.#session(connection, session.refreshToken);
    daemonSession.seed(session);
    this.#sessions.set(connection.id, daemonSession);
    this.#states.set(connection.id, "connected");
    return this.list().find((c) => c.id === connection.id)!;
  }

  /**
   * Join a workspace on another computer with an invite link (ADR-0008, ADR-0010). The very first
   * connection is already pinned to the key in the link, so the invite code and the new tokens
   * only ever reach that daemon.
   */
  async join(input: { link: string; displayName: string; label?: string }): Promise<Connection> {
    const invite = parseInviteLink(input.link);
    if (!invite) {
      throw new ORPCError("BAD_REQUEST", {
        message: "That isn't an invite link. Paste the selfhost://join or https:// invite link.",
      });
    }
    const target = {
      kind: "remote" as const,
      endpoint: inviteLinkUrl(invite),
      ...(invite.fingerprint ? { fingerprint: invite.fingerprint } : {}),
    };
    const client = this.deps.createClient(target);
    let session: Awaited<ReturnType<DaemonClient["invites"]["redeem"]>>;
    try {
      session = await client.invites.redeem({
        code: invite.code,
        displayName: input.displayName,
        device: this.deps.deviceInfo,
      });
    } catch (error) {
      throw joinError(error, invite.address);
    }
    // Joining the same workspace again (e.g. after being removed) replaces the old connection.
    for (const old of this.deps.vault
      .list()
      .filter((c) => c.kind === "remote" && c.workspaceId === session.workspaceId)) {
      this.remove(old.id);
    }
    const connection: SavedConnection = {
      id: crypto.randomUUID(),
      // The engine's workspace name is asked for below; the address does until then.
      label: input.label ?? invite.address.replace(/:\d+$/, ""),
      ...(input.label && { customLabel: true }),
      ...target,
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    await this.deps.vault.save(connection, session.refreshToken);
    const daemonSession = this.#session(connection, session.refreshToken);
    daemonSession.seed(session);
    this.#sessions.set(connection.id, daemonSession);
    this.#states.set(connection.id, "connected");
    await this.#checkLabel(connection.id);
    return this.list().find((c) => c.id === connection.id)!;
  }

  /** Name a connection on this device; the engine's name no longer replaces it. */
  rename(id: string, label: string): Connection {
    if (!this.deps.vault.list().some((c) => c.id === id)) {
      throw new ORPCError("NOT_FOUND", { message: "Unknown connection" });
    }
    this.deps.vault.update(id, { label, customLabel: true });
    return this.list().find((c) => c.id === id)!;
  }

  /**
   * Label a remote connection with its workspace's name, once per run (a joined workspace used to
   * be named after the engine's address). Not when the person named it, and never fatal.
   */
  async #checkLabel(id: string): Promise<void> {
    const saved = this.deps.vault.list().find((c) => c.id === id);
    const session = this.#sessions.get(id);
    if (!saved || saved.kind !== "remote" || saved.customLabel || !session) return;
    if (this.#labelsChecked.has(id)) return;
    this.#labelsChecked.add(id);
    try {
      const { workspaceName } = await session.call((client) => client.auth.whoami());
      const name = workspaceLabel(workspaceName);
      const current = this.deps.vault.list().find((c) => c.id === id);
      if (name && current && !current.customLabel && current.label !== name) {
        this.deps.vault.update(id, { label: name });
      }
    } catch {
      this.#labelsChecked.delete(id); // try again on a later call
    }
  }

  remove(id: string): { id: string } {
    this.#sessions.delete(id);
    this.#states.delete(id);
    this.deps.vault.remove(id);
    return { id };
  }

  /** Forward one daemon procedure on a connection. */
  async call(
    connectionId: string,
    path: readonly string[],
    input: unknown,
    retried = false,
  ): Promise<unknown> {
    let session: DaemonSession | undefined;
    try {
      session = await this.#sessionFor(connectionId);
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      this.#states.set(connectionId, "unreachable");
      throw unreachable(error);
    }
    if (!session) {
      if (this.deps.vault.list().some((c) => c.id === connectionId)) {
        throw new ORPCError("UNAUTHORIZED", { message: "This device must be paired again" });
      }
      throw new ORPCError("NOT_FOUND", { message: "Unknown connection" });
    }
    try {
      const result = await session.call((client) => {
        const procedure = resolveProcedure(client, path);
        if (!procedure)
          throw new ORPCError("NOT_FOUND", { message: `Unknown procedure ${path.join(".")}` });
        return procedure(input);
      });
      this.#states.set(connectionId, "connected");
      void this.#checkLabel(connectionId);
      return result;
    } catch (error) {
      if (error instanceof SessionRevokedError) {
        this.#states.set(connectionId, "unauthorized");
        this.#sessions.delete(connectionId);
        // This computer's engine: sign in again over its pipe, then try once more.
        if (!retried && (await this.#sessionFor(connectionId))) {
          return this.call(connectionId, path, input, true);
        }
        throw new ORPCError("UNAUTHORIZED", { message: error.message });
      }
      if (isNetworkError(error)) {
        this.#states.set(connectionId, "unreachable");
        throw unreachable(error);
      }
      throw error;
    }
  }

  /**
   * The connection's live events, for as long as `signal` is open (ADR-0023). The daemon ends its
   * stream when the access token expires and drops it when it restarts, so this reopens it,
   * waiting longer after each failure (up to 30 s). `stream.connected` marks every (re)open.
   */
  async *events(connectionId: string, signal: AbortSignal): AsyncGenerator<LiveEvent> {
    let delay = 1000;
    // One per attempt: `wake` drops the stream or the wait under way, and the loop starts over.
    let attempt = new AbortController();
    let open = false;
    const end = () => attempt.abort();
    const reconnect = () => {
      delay = 1000;
      attempt.abort();
    };
    const backOff = (current: AbortSignal) => {
      const wait = delay;
      delay = Math.min(delay * 2, 30_000);
      return sleep(wait, current);
    };
    signal.addEventListener("abort", end);
    this.#streams.add(reconnect);
    try {
      while (!signal.aborted) {
        attempt = new AbortController();
        const current = attempt.signal;
        let session: DaemonSession | undefined;
        try {
          session = await this.#sessionFor(connectionId);
        } catch (error) {
          if (signal.aborted) return;
          if (!isNetworkError(error)) throw error;
          this.#states.set(connectionId, "unreachable");
          await backOff(current);
          continue;
        }
        if (!session) {
          if (this.deps.vault.list().some((c) => c.id === connectionId)) {
            throw new ORPCError("UNAUTHORIZED", { message: "This device must be paired again" });
          }
          throw new ORPCError("NOT_FOUND", { message: "Unknown connection" });
        }
        try {
          const stream = await session.call((client) =>
            client.events.stream(undefined, { signal: current }),
          );
          this.#states.set(connectionId, "connected");
          delay = 1000;
          open = true;
          yield { type: "stream.connected", at: Date.now() };
          for await (const event of stream) yield event;
          // Ended by the daemon (token expired): reopen with a fresh one, without spinning.
          await sleep(250, current);
        } catch (error) {
          if (signal.aborted) return;
          if (current.aborted) continue;
          if (error instanceof SessionRevokedError) {
            this.#states.set(connectionId, "unauthorized");
            this.#sessions.delete(connectionId);
            if (this.deps.vault.list().find((c) => c.id === connectionId)?.kind === "local") {
              continue; // signs in again over the pipe at the top of the loop
            }
            throw new ORPCError("UNAUTHORIZED", { message: error.message });
          }
          // A stream that broke is reopened first: a phone back from the background, a tunnel
          // that recycles its connections. The engine is away only if that fails too.
          const broke = open;
          open = false;
          if (isNetworkError(error)) {
            if (broke) {
              await sleep(250, current);
              continue;
            }
            this.#states.set(connectionId, "unreachable");
          }
          await backOff(current);
        }
      }
    } finally {
      signal.removeEventListener("abort", end);
      this.#streams.delete(reconnect);
      attempt.abort();
    }
  }

  /**
   * Reconnect every event stream now: the device slept, came back to the app or changed networks,
   * so an open stream may be dead without knowing it, and a wait between tries is pointless.
   */
  wake(): void {
    for (const reconnect of this.#streams) reconnect();
  }

  /**
   * The connection's session. This computer's engine signs its owner in again over the local pipe
   * when the saved token is gone: the keychain was reset or locked, or there is none and tokens
   * only lived in memory (ADR-0039). Remote engines need a new invite instead.
   */
  async #sessionFor(connectionId: string): Promise<DaemonSession | undefined> {
    const existing = this.#sessions.get(connectionId);
    if (existing) return existing;
    const saved = this.deps.vault.list().find((c) => c.id === connectionId);
    if (saved?.kind !== "local") return undefined;
    let pending = this.#signingIn.get(connectionId);
    if (!pending) {
      pending = this.#signInLocally(saved).finally(() => this.#signingIn.delete(connectionId));
      this.#signingIn.set(connectionId, pending);
    }
    return pending;
  }

  async #signInLocally(saved: SavedConnection): Promise<DaemonSession | undefined> {
    const client = this.deps.createClient({ kind: "local", endpoint: saved.endpoint });
    let session: Awaited<ReturnType<DaemonClient["auth"]["signInLocally"]>>;
    try {
      session = await client.auth.signInLocally({
        deviceId: saved.deviceId,
        device: this.deps.deviceInfo,
      });
    } catch (error) {
      if (isNetworkError(error)) throw error;
      return undefined; // no owner, or an engine that can't do this yet
    }
    // Another workspace answers there now (the engine was reset): that's a new setup.
    if (session.workspaceId !== saved.workspaceId) return undefined;
    const connection: SavedConnection = {
      ...saved,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    await this.deps.vault.save(connection, session.refreshToken);
    const daemonSession = this.#session(connection, session.refreshToken);
    daemonSession.seed(session);
    this.#sessions.set(connection.id, daemonSession);
    this.#states.set(connection.id, "connected");
    return daemonSession;
  }

  #localTarget(): { kind: "local"; endpoint: string } {
    if (this.deps.localEndpoint === undefined) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "This device doesn't run an engine. Join a workspace with an invite link.",
      });
    }
    return { kind: "local", endpoint: this.deps.localEndpoint };
  }

  #session(connection: SavedConnection, refreshToken: string): DaemonSession {
    return new DaemonSession(refreshToken, {
      createClient: (token) => this.deps.createClient(connection, token),
      // On disk before it is used: an app killed in between still holds a token the engine takes.
      // The session keeps the new token either way; a failed write only costs a sign-in later.
      onRotate: (next) =>
        this.deps.vault
          .rotate(connection.id, next)
          .catch((error: unknown) =>
            console.warn(`Couldn't save a rotated token: ${String(error)}`),
          ),
    });
  }
}
