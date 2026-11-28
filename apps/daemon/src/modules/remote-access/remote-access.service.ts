import os from "node:os";
import { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import type { RemoteAccess } from "@selfhost/contracts";
import { identityQueries, type Store } from "@selfhost/db";
import type { DaemonConfig } from "../../core/config.js";
import { loadOrCreateTlsIdentity, type TlsIdentity } from "../../core/tls/certificate.js";
import type { Caller } from "../../gateway/access.js";
import type { RemoteListener } from "./remote-listener.js";

interface Settings {
  enabled: boolean;
  host: string;
  port: number;
}

const DEFAULTS: Settings = { enabled: false, host: "0.0.0.0", port: 7443 };

/** Turning remote access on and off, and keeping the listener in line with that (ADR-0010). */
export class RemoteAccessService {
  readonly #log = new Logger("RemoteAccess");
  #identity: TlsIdentity | undefined;
  #error: string | null = null;
  #boundPort: number | undefined;

  constructor(
    private readonly store: Store,
    private readonly config: Pick<DaemonConfig, "dataDir" | "remoteListen">,
    private readonly listener: RemoteListener,
  ) {}

  /** After the local listener is up: start remote access if it's on. */
  async resume(): Promise<void> {
    await this.#apply(await this.#settings());
  }

  async shutdown(): Promise<void> {
    await this.listener.stop();
  }

  /**
   * Where members connect and which key they pin, while remote access is up. The address is the
   * listening host when it's a specific one, otherwise this computer's name.
   */
  async inviteTarget(): Promise<{ address: string; fingerprint: string } | undefined> {
    if (!this.listener.listening || this.#boundPort === undefined) return undefined;
    const { host } = await this.#settings();
    const name = host === "0.0.0.0" || host === "::" ? os.hostname() : host;
    const shown = name.includes(":") ? `[${name}]` : name;
    return { address: `${shown}:${this.#boundPort}`, fingerprint: (await this.#tls()).fingerprint };
  }

  async get(_caller: Caller): Promise<RemoteAccess> {
    return this.#view(await this.#settings());
  }

  async update(
    caller: Caller,
    input: { enabled: boolean; host?: string; port?: number },
  ): Promise<RemoteAccess> {
    if (!caller.isOwner) {
      throw new ORPCError("FORBIDDEN", { message: "Only the owner can change remote access" });
    }
    if (this.config.remoteListen) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Remote access is set by SELFHOST_REMOTE_LISTEN on this machine",
      });
    }
    const next: Settings = {
      ...(await this.#settings()),
      enabled: input.enabled,
      ...(input.host !== undefined && { host: input.host }),
      ...(input.port !== undefined && { port: input.port }),
    };
    await this.store.tx(async (db) => {
      const q = identityQueries(this.store.t);
      const ws = await q.getWorkspace(db);
      if (!ws) throw new ORPCError("NOT_FOUND", { message: "Workspace not set up" });
      await q.setWorkspaceSettings(db, ws.id, { ...ws.settings, remoteAccess: next });
    });
    await this.#apply(next);
    this.#log.log(
      next.enabled ? `Remote access turned on at ${next.host}:${next.port}` : "Remote access off",
    );
    return this.#view(next);
  }

  async #settings(): Promise<Settings> {
    if (this.config.remoteListen) return { enabled: true, ...this.config.remoteListen };
    const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
    const saved = (ws?.settings as { remoteAccess?: Partial<Settings> } | undefined)?.remoteAccess;
    return { ...DEFAULTS, ...saved };
  }

  async #apply(settings: Settings): Promise<void> {
    if (!settings.enabled) {
      await this.listener.stop();
      this.#error = null;
      this.#boundPort = undefined;
      return;
    }
    try {
      const identity = await this.#tls();
      const { port } = await this.listener.start(settings.host, settings.port, identity);
      this.#boundPort = port;
      this.#error = null;
    } catch (error) {
      this.#boundPort = undefined;
      const code = (error as NodeJS.ErrnoException).code;
      this.#error =
        code === "EADDRINUSE"
          ? `Port ${settings.port} is already in use. Pick another port.`
          : code === "EACCES"
            ? `Not allowed to listen on port ${settings.port}. Pick a port above 1024.`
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

  async #view(settings: Settings): Promise<RemoteAccess> {
    return {
      enabled: settings.enabled,
      host: settings.host,
      port: this.#boundPort ?? settings.port,
      managedByEnvironment: this.config.remoteListen !== undefined,
      listening: this.listener.listening,
      fingerprint: (await this.#tls()).fingerprint,
      error: this.#error,
    };
  }
}
