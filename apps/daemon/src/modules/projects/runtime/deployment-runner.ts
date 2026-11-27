import fs from "node:fs";
import path from "node:path";
import type { DeploymentState, RuntimeStatus } from "@selfhost/contracts";
import {
  projectQueries,
  uuidv7,
  type DeploymentRow,
  type ProjectQueries,
  type ServiceRow,
  type Store,
} from "@selfhost/db";
import type { Driver, DriverContext, RestartPolicy } from "@selfhost/plugin-sdk";
import { LogWriter, type ProcessState } from "@selfhost/supervisor-protocol";
import { buildServiceEnv } from "../settings/service-env.js";
import type { SecretBox } from "../settings/secret-box.js";
import { waitUntilReady } from "./health.js";

/** Deployments that are still in progress. */
export const IN_PROGRESS: readonly DeploymentState[] = [
  "queued",
  "preparing",
  "building",
  "starting",
];
/** Deployments whose app may be running. */
export const LIVE: readonly DeploymentState[] = [...IN_PROGRESS, "running"];

const STOP_GRACE_MS = 10_000;

export interface RunnerOptions {
  store: Store;
  driver: Driver;
  secrets: SecretBox;
  /** `<dataDir>/logs` — one folder per service. */
  logsDir: string;
  /** Current process states from the supervisor, by service id (undefined = unreachable). */
  processStates(): Promise<Map<string, ProcessState> | undefined>;
  startTimeoutMs?: number;
  now?: () => number;
}

interface Active {
  deploymentId: string;
  controller: AbortController;
  done: Promise<void>;
}

/**
 * Runs deployments through the state machine (02-domain-model):
 * queued → building → starting → running, or failed. A new deployment of a service cancels one
 * in progress, and the previous app keeps serving until the new one has been built.
 */
export class DeploymentRunner {
  readonly #o: Required<Omit<RunnerOptions, "now" | "startTimeoutMs">> & {
    now: () => number;
    startTimeoutMs: number;
  };
  readonly #q: ProjectQueries;
  readonly #active = new Map<string, Active>();

  constructor(opts: RunnerOptions) {
    this.#o = { now: Date.now, startTimeoutMs: 60_000, ...opts };
    this.#q = projectQueries(opts.store.t);
  }

  logDir(serviceId: string): string {
    return path.join(this.#o.logsDir, serviceId);
  }

  /** Create a deployment and run it in the background. */
  async deploy(
    service: ServiceRow,
    opts: { trigger: DeploymentRow["trigger"]; userId: string | null },
  ): Promise<DeploymentRow> {
    if (!service.plan) throw new Error("This service has no plan to deploy yet");
    await this.#cancel(service.id);
    const { store } = this.#o;
    const deployment = await store.tx(async (db) => {
      const row: DeploymentRow = {
        id: uuidv7(),
        workspaceId: service.workspaceId,
        serviceId: service.id,
        number: await this.#q.nextDeploymentNumber(db, service.workspaceId, service.id),
        trigger: opts.trigger,
        plan: service.plan as NonNullable<ServiceRow["plan"]>,
        state: "queued",
        error: null,
        createdByUserId: opts.userId,
        createdAt: this.#o.now(),
        startedAt: null,
        finishedAt: null,
      };
      await this.#q.insertDeployment(db, row);
      return row;
    });
    const controller = new AbortController();
    const done = this.#run(service, deployment, controller.signal).finally(() => {
      if (this.#active.get(service.id)?.deploymentId === deployment.id) {
        this.#active.delete(service.id);
      }
    });
    this.#active.set(service.id, { deploymentId: deployment.id, controller, done });
    return deployment;
  }

  /** Stop a service's app (and any deployment in progress). */
  async stop(service: ServiceRow): Promise<void> {
    await this.#cancel(service.id);
    const log = new LogWriter(this.logDir(service.id));
    await this.#o.driver.stop(
      this.#context(service, "", {}, new AbortController().signal),
      {
        driver: "native",
        ref: service.id,
      },
      { graceMs: STOP_GRACE_MS },
    );
    const live = await this.#o.store.run((db) =>
      this.#q.deploymentsInState(db, service.workspaceId, LIVE),
    );
    for (const d of live.filter((x) => x.serviceId === service.id)) {
      await this.#setState(d, "stopped", { finishedAt: this.#o.now() });
    }
    log.system("Stopped");
  }

  /** Wait for a service's deployment in progress (tests, shutdown). */
  async settled(serviceId: string): Promise<void> {
    await this.#active.get(serviceId)?.done;
  }

  /** Live status of each service's app, from the supervisor. */
  async statuses(): Promise<Map<string, RuntimeStatus> | undefined> {
    const states = await this.#o.processStates();
    if (!states) return undefined;
    const map = new Map<string, RuntimeStatus>();
    for (const [id, p] of states) {
      map.set(id, p.state === "exited" ? "stopped" : p.state === "crashed" ? "crashed" : p.state);
    }
    for (const id of this.#active.keys()) if (!map.has(id)) map.set(id, "starting");
    return map;
  }

  /** The supervisor reported a process change: record crashes against the running deployment. */
  async onProcessState(workspaceId: string, state: ProcessState): Promise<void> {
    if (state.state !== "crashed" || this.#active.has(state.id)) return;
    const live = await this.#o.store.run((db) =>
      this.#q.deploymentsInState(db, workspaceId, ["running"]),
    );
    for (const d of live.filter((x) => x.serviceId === state.id)) {
      await this.#setState(d, "crashed", {
        finishedAt: this.#o.now(),
        error: "The app keeps crashing, so it was stopped. The logs show why.",
      });
    }
  }

  /**
   * After a daemon (re)start: deployments interrupted mid-way failed; running ones whose app is
   * gone (e.g. after a reboot) are redeployed when the service starts automatically.
   */
  async reconcile(workspaceId: string): Promise<void> {
    const { store } = this.#o;
    const live = await store.run((db) => this.#q.deploymentsInState(db, workspaceId, LIVE));
    if (live.length === 0) return; // nothing to check: don't start the supervisor for nothing
    const states = await this.#o.processStates();
    for (const d of live) {
      if (d.state !== "running") {
        await this.#setState(d, "failed", {
          finishedAt: this.#o.now(),
          error: "The engine restarted while this deployment was running. Deploy again.",
        });
        continue;
      }
      const p = states?.get(d.serviceId);
      if (!states || (p && p.state !== "exited" && p.state !== "crashed")) continue;
      const service = await store.run((db) => this.#q.getService(db, workspaceId, d.serviceId));
      if (service?.autoStart) {
        await this.#setState(d, "superseded", { finishedAt: this.#o.now() });
        await this.deploy(service, { trigger: "autostart", userId: null });
      } else {
        await this.#setState(d, "stopped", { finishedAt: this.#o.now() });
      }
    }
  }

  async #cancel(serviceId: string): Promise<void> {
    const active = this.#active.get(serviceId);
    if (!active) return;
    active.controller.abort();
    await active.done;
  }

  #context(
    service: ServiceRow,
    deploymentId: string,
    env: Record<string, string>,
    signal: AbortSignal,
    log?: LogWriter,
  ): DriverContext {
    return {
      workspaceId: service.workspaceId,
      serviceId: service.id,
      deploymentId,
      sourceRoot: service.source.path,
      env,
      restartPolicy: service.restartPolicy as RestartPolicy,
      logDir: this.logDir(service.id),
      signal,
      log: (line, stream = "system") => log?.line(stream, line),
    };
  }

  async #run(service: ServiceRow, deployment: DeploymentRow, signal: AbortSignal): Promise<void> {
    const log = new LogWriter(this.logDir(service.id), { deploymentId: deployment.id });
    const { driver, store } = this.#o;
    const plan = deployment.plan;
    try {
      log.system(`Deployment #${deployment.number} started`);
      const settings = await store.run((db) =>
        this.#q.listEnv(db, service.workspaceId, service.id),
      );
      const { env, missing } = buildServiceEnv({
        plan,
        settings,
        secrets: this.#o.secrets,
        port: service.port,
      });
      if (missing.length > 0) {
        throw new DeployError(
          `Fill in the required setting${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`,
        );
      }
      if (!fs.existsSync(service.source.path)) {
        throw new DeployError(`The project folder is gone: ${service.source.path}`);
      }
      const ctx = this.#context(service, deployment.id, env, signal, log);

      await this.#setState(deployment, "building", { startedAt: this.#o.now() });
      const artifact = await driver.prepare(ctx, plan);
      if (signal.aborted) throw new CancelledError();

      // Swap: stop the previous app only now that the new build succeeded.
      await this.#retirePrevious(service, deployment, ctx);
      await this.#setState(deployment, "starting");
      const handle = await driver.start(ctx, artifact);
      const servesPort = plan.staticOutput !== undefined || plan.ports.length > 0;
      const outcome = await waitUntilReady({
        port: servesPort && service.port !== null ? service.port : undefined,
        isAlive: async () => {
          const status = await driver.status(ctx, handle);
          return status === "running" || status === "starting";
        },
        timeoutMs: this.#o.startTimeoutMs,
        signal,
      });
      if (outcome === "cancelled") throw new CancelledError();
      if (outcome !== "ready") {
        await driver.stop(ctx, handle, { graceMs: 2000 }).catch(() => {});
        throw new DeployError(
          outcome === "exited"
            ? "The app stopped right after starting. The logs show why."
            : `The app didn't start answering on port ${service.port} within ${Math.round(this.#o.startTimeoutMs / 1000)}s. Make sure it listens on the PORT setting.`,
        );
      }
      await this.#setState(deployment, "running");
      log.system(
        service.port !== null && servesPort
          ? `Running at http://127.0.0.1:${service.port}`
          : "Running",
      );
    } catch (error) {
      if (error instanceof CancelledError || signal.aborted) {
        log.system("Cancelled");
        await this.#setState(deployment, "superseded", { finishedAt: this.#o.now() });
        return;
      }
      const message =
        error instanceof DeployError
          ? error.message
          : `${error instanceof Error ? error.message : String(error)}. The logs show what went wrong.`;
      log.system(`Deployment failed: ${message}`);
      await this.#setState(deployment, "failed", { finishedAt: this.#o.now(), error: message });
    } finally {
      log.flush();
    }
  }

  async #retirePrevious(service: ServiceRow, current: DeploymentRow, ctx: DriverContext) {
    const states = await this.#o.processStates();
    const process = states?.get(service.id);
    if (process && process.state !== "exited" && process.state !== "crashed") {
      ctx.log("Stopping the previous version");
      await this.#o.driver.stop(
        ctx,
        { driver: "native", ref: service.id },
        { graceMs: STOP_GRACE_MS },
      );
    }
    const live = await this.#o.store.run((db) =>
      this.#q.deploymentsInState(db, service.workspaceId, ["running", "crashed"]),
    );
    for (const d of live.filter((x) => x.serviceId === service.id && x.id !== current.id)) {
      await this.#setState(d, "superseded", { finishedAt: this.#o.now() });
    }
  }

  async #setState(
    deployment: DeploymentRow,
    state: DeploymentState,
    patch: Partial<Pick<DeploymentRow, "startedAt" | "finishedAt" | "error">> = {},
  ): Promise<void> {
    Object.assign(deployment, { state, ...patch });
    await this.#o.store.run((db) =>
      this.#q.updateDeployment(db, deployment.workspaceId, deployment.id, { state, ...patch }),
    );
  }
}

/** A failure with a message already fit for the user. */
class DeployError extends Error {}
class CancelledError extends Error {}
