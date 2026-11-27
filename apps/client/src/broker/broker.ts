import { randomUUID } from "node:crypto";
import { ORPCError } from "@orpc/client";
import type {
  Connection,
  ConnectionState,
  DaemonClient,
  LocalDaemonStatus,
} from "@selfhost/client-sdk";
import { resolveProcedure } from "./procedures.js";
import { DaemonSession, SessionRevokedError } from "./session.js";
import type { ConnectionVault, SavedConnection } from "./vault.js";

export interface BrokerDeps {
  vault: ConnectionVault;
  /** This user's local daemon endpoint (ADR-0010). */
  localEndpoint: string;
  /** A client for a saved or prospective connection, optionally with an access token. */
  createClient(
    target: Pick<SavedConnection, "kind" | "endpoint">,
    accessToken?: string,
  ): DaemonClient;
  /** Shown to other members as this device's name. */
  deviceInfo: { name: string; platform: string };
}

const isNetworkError = (error: unknown): boolean => {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EPIPE";
};

/**
 * The main-process connection broker (04-client): owns every daemon connection and its tokens.
 * The renderer only ever sees connection metadata and procedure results.
 */
export class Broker {
  readonly #sessions = new Map<string, DaemonSession>();
  readonly #states = new Map<string, ConnectionState>();

  constructor(private readonly deps: BrokerDeps) {}

  init(): void {
    this.deps.vault.load();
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
      };
    } catch (error) {
      if (!isNetworkError(error)) throw error;
      return {
        running: false,
        daemonVersion: null,
        ownerClaimed: null,
        connectionId: saved?.id ?? null,
      };
    }
  }

  /** Become the owner of the local daemon without typing the setup code (04-client). */
  async claimLocal(input: { displayName: string; label?: string }): Promise<Connection> {
    const target = { kind: "local" as const, endpoint: this.deps.localEndpoint };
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
      id: randomUUID(),
      label: input.label ?? "This computer",
      ...target,
      workspaceId: session.workspaceId,
      userId: session.userId,
      deviceId: session.deviceId,
    };
    this.deps.vault.save(connection, session.refreshToken);
    const daemonSession = this.#session(connection, session.refreshToken);
    daemonSession.seed(session);
    this.#sessions.set(connection.id, daemonSession);
    this.#states.set(connection.id, "connected");
    return this.list().find((c) => c.id === connection.id)!;
  }

  remove(id: string): { id: string } {
    this.#sessions.delete(id);
    this.#states.delete(id);
    this.deps.vault.remove(id);
    return { id };
  }

  /** Forward one daemon procedure on a connection. */
  async call(connectionId: string, path: readonly string[], input: unknown): Promise<unknown> {
    const session = this.#sessions.get(connectionId);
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
      return result;
    } catch (error) {
      if (error instanceof SessionRevokedError) {
        this.#states.set(connectionId, "unauthorized");
        this.#sessions.delete(connectionId);
        throw new ORPCError("UNAUTHORIZED", { message: error.message });
      }
      if (isNetworkError(error)) {
        this.#states.set(connectionId, "unreachable");
        throw new ORPCError("SERVICE_UNAVAILABLE", { message: "The daemon is not reachable" });
      }
      throw error;
    }
  }

  #session(connection: SavedConnection, refreshToken: string): DaemonSession {
    return new DaemonSession(refreshToken, {
      createClient: (token) => this.deps.createClient(connection, token),
      onRotate: (next) => this.deps.vault.rotate(connection.id, next),
    });
  }
}
