import path from "node:path";
import { ORPCError } from "@orpc/server";
import { identityQueries, projectQueries, uuidv7, type ServiceRow, type Store } from "@selfhost/db";
import type { Caller } from "../../gateway/access.js";

/** Finds the service a workbench call is about, and records what was done to it. */
export class AppContext {
  readonly #q;
  readonly #id;

  constructor(
    readonly store: Store,
    private readonly now: () => number = Date.now,
  ) {
    this.#q = projectQueries(store.t);
    this.#id = identityQueries(store.t);
  }

  async service(caller: Caller, id: string): Promise<ServiceRow> {
    const service = await this.store.run((db) => this.#q.getService(db, caller.workspaceId, id));
    if (!service) throw new ORPCError("NOT_FOUND", { message: "App not found" });
    return service;
  }

  /** The app's folder on this machine. */
  root(service: ServiceRow): string {
    return path.resolve(service.source.path);
  }

  /** Where its commands run: the folder plus the plan's working directory. */
  workdir(service: ServiceRow): string {
    return path.resolve(service.source.path, service.plan?.workdir ?? ".");
  }

  async audit(
    caller: Caller,
    action: string,
    target: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await this.store.run((db) =>
      this.#id.appendAudit(db, {
        id: uuidv7(),
        workspaceId: caller.workspaceId,
        actorUserId: caller.userId,
        actorDeviceId: caller.deviceId,
        action,
        target,
        metadata,
        at: this.now(),
      }),
    );
  }
}
