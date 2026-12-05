import type { CommitRef, DeploymentTrigger } from "@selfhost/contracts";
import {
  automationQueries,
  defaultAutomation,
  identityQueries,
  projectQueries,
  uuidv7,
  type AutomationPatch,
  type AutomationRow,
  type Db,
  type ServiceRow,
  type Store,
} from "@selfhost/db";
import type { EventBus } from "../../core/events/event-bus.js";
import type { DeploymentRunner } from "../projects/runtime/deployment-runner.js";

/** The outcome of a deployment the engine started by itself. */
export type AutoDeployResult = { deployed: number } | { skipped: string };

/**
 * What push-to-deploy and schedules share: their rows, the event that tells clients to reload,
 * the audit log, and the rule for deploying on their own (ADR-0048).
 */
export class AutomationStore {
  readonly q;
  readonly projects;
  readonly #id;

  constructor(
    readonly store: Store,
    private readonly runner: DeploymentRunner,
    private readonly events: EventBus | undefined,
    readonly now: () => number = Date.now,
  ) {
    this.q = automationQueries(store.t);
    this.projects = projectQueries(store.t);
    this.#id = identityQueries(store.t);
  }

  async row(workspaceId: string, serviceId: string): Promise<AutomationRow> {
    const row = await this.store.run((db) => this.q.get(db, workspaceId, serviceId));
    return row ?? defaultAutomation(workspaceId, serviceId, this.now());
  }

  async service(workspaceId: string, serviceId: string): Promise<ServiceRow | undefined> {
    return this.store.run((db) => this.projects.getService(db, workspaceId, serviceId));
  }

  /** Change a service's row (creating it), inside `db`'s transaction when given. */
  async save(
    workspaceId: string,
    serviceId: string,
    patch: AutomationPatch,
    db?: Db,
  ): Promise<void> {
    const write = (d: Db) =>
      this.q.upsert(d, defaultAutomation(workspaceId, serviceId, this.now()), {
        ...patch,
        updatedAt: this.now(),
      });
    await (db ? write(db) : this.store.run(write));
  }

  changed(service: Pick<ServiceRow, "workspaceId" | "projectId" | "id">): void {
    this.events?.emit("automation.changed", service.workspaceId, {
      projectId: service.projectId,
      serviceId: service.id,
    });
  }

  /** An audit entry; `userId` null means the engine did it on its own. */
  async audit(
    workspaceId: string,
    action: string,
    target: string,
    metadata: Record<string, unknown>,
    actor: { userId: string | null; deviceId: string | null } = { userId: null, deviceId: null },
    db?: Db,
  ): Promise<void> {
    const write = (d: Db) =>
      this.#id.appendAudit(d, {
        id: uuidv7(),
        workspaceId,
        actorUserId: actor.userId,
        actorDeviceId: actor.deviceId,
        action,
        target,
        metadata,
        at: this.now(),
      });
    await (db ? write(db) : this.store.run(write));
  }

  /**
   * Deploy on the engine's own initiative. An app someone stopped stays stopped (as with starting
   * with the computer): it picks up the change the next time someone starts it.
   */
  async deploy(
    service: ServiceRow,
    trigger: Extract<DeploymentTrigger, "git" | "schedule">,
    revision: CommitRef | null = null,
  ): Promise<AutoDeployResult> {
    if (!service.plan) return { skipped: "The app has no start command yet." };
    const [latest] = await this.store.run((db) =>
      this.projects.listDeployments(db, service.workspaceId, service.id, 1),
    );
    if (latest?.state === "stopped") {
      return { skipped: "The app is stopped, so it wasn't started." };
    }
    const deployment = await this.runner.deploy(service, { trigger, userId: null, revision });
    return { deployed: deployment.number };
  }
}
