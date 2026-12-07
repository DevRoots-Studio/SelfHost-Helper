import { ORPCError } from "@orpc/server";
import type { V0Data } from "@selfhost/client-sdk";
import { backUpV0Data, readV0Data, type V0Decrypt } from "./v0-data.js";
import type { V0ImportStore } from "./v0-import-state.js";

export interface V0BridgeDeps {
  /** The Electron data folder v0 shared with V1 (`app.getPath("userData")`). */
  dir: string;
  store: V0ImportStore;
  decrypt: V0Decrypt;
  /** Forwards a daemon procedure on a connection (the broker's `call`). */
  call(connectionId: string, path: readonly string[], input: unknown): Promise<unknown>;
}

/**
 * The broker's side of the v0 importer (ADR-0017): reads v0's data, remembers what became what,
 * and starts named tunnels with v0's tokens so the page never holds them.
 */
export class V0Bridge {
  constructor(private readonly deps: V0BridgeDeps) {}

  async read(): Promise<V0Data> {
    const v0 = await readV0Data(this.deps.dir, this.deps.decrypt);
    if (!v0.found) return { state: "none" };
    if (v0.legacyOnly) return { state: "legacy" };
    try {
      backUpV0Data(this.deps.dir);
    } catch (error) {
      console.error("Couldn't back up v0's data:", error);
    }
    const state = this.deps.store.read();
    return {
      state: "found",
      groups: v0.categories.map((c) => ({
        id: c.id,
        name: c.name,
        imported: state.categories[c.id] ?? null,
      })),
      apps: v0.projects.map((p) => {
        const imported = state.imported[p.uuid];
        return {
          uuid: p.uuid,
          name: p.name,
          path: p.path,
          script: p.script,
          autoStart: p.autoStart,
          env: p.env,
          rawEnv: p.rawEnv,
          description: p.description,
          categoryId: p.categoryId,
          type: p.type,
          nodeVersion: p.nodeVersion,
          pythonVersion: p.pythonVersion,
          tunnel: {
            mode: p.tunnel.mode,
            autoStart: p.tunnel.autoStart,
            hasToken: p.tunnel.token !== null,
            tokenUnreadable: p.tunnel.tokenUnreadable,
          },
          imported: imported
            ? { connectionId: imported.connectionId, projectId: imported.projectId }
            : null,
        };
      }),
      skipped: v0.skipped,
      dismissed: state.dismissedAt !== null,
    };
  }

  recordApp(input: { uuid: string; connectionId: string; projectId: string }): { ok: true } {
    this.deps.store.update((s) => {
      s.imported[input.uuid] = {
        connectionId: input.connectionId,
        projectId: input.projectId,
        at: Date.now(),
      };
    });
    return { ok: true };
  }

  recordGroup(input: { id: string; connectionId: string; categoryId: string }): { ok: true } {
    this.deps.store.update((s) => {
      s.categories[input.id] = { connectionId: input.connectionId, categoryId: input.categoryId };
    });
    return { ok: true };
  }

  async startTunnel(input: {
    uuid: string;
    connectionId: string;
    serviceId: string;
  }): Promise<{ ok: true }> {
    const v0 = await readV0Data(this.deps.dir, this.deps.decrypt);
    const app = v0.found && !v0.legacyOnly ? v0.projects.find((p) => p.uuid === input.uuid) : null;
    if (!app?.tunnel.token) {
      throw new ORPCError("NOT_FOUND", { message: "v0 has no tunnel token saved for this app" });
    }
    await this.deps.call(input.connectionId, ["tunnels", "start"], {
      id: input.serviceId,
      kind: "token",
      token: app.tunnel.token,
      autoStart: app.tunnel.autoStart,
    });
    return { ok: true };
  }

  dismiss(): { ok: true } {
    this.deps.store.update((s) => {
      s.dismissedAt = Date.now();
    });
    return { ok: true };
  }
}
