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
import type { EventBus } from "../../../core/events/event-bus.js";
import { JobInterruptedError, type JobQueue } from "../../../core/jobs/job-queue.js";
import { buildServiceEnv } from "../settings/service-env.js";
import type { SecretBox } from "../../../core/secrets/secret-box.js";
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

/** The job that runs one deployment; keyed by service so a service deploys one at a time. */
export const DEPLOY_JOB = "deployment.run";

export interface RunnerOptions {
  store: Store;
  driver: Driver;
  secrets: SecretBox;
  jobs: JobQueue;
  events?: EventBus;
  /** `<dataDir>/logs` — one folder per service. */
  logsDir: string;
  /** Current process states from the supervisor, by service id (undefined = unreachable). */
  processStates(): Promise<Map<string, ProcessState> | undefined>;
  startTimeoutMs?: number;
  now?: () => number;
}

/**
 * Runs deployments through the state machine (02-domain-model):
 * queued → building → starting → running, or failed. Each deployment is a durable job
 * (ADR-0023): a new deployment of a service cancels one in progress, the previous app keeps
 * serving until the new one has been built, and a deployment interrupted by a daemon restart
 * starts over when the daemon is back.
 */
export class DeploymentRunner {
  readonly #o: Required<Omit<RunnerOptions, "now" | "startTimeoutMs" | "events">> & {
    now: () => number;
    startTimeoutMs: number;
    events: EventBus | undefined;
  };
  readonly #q: ProjectQueries;
  /** service id → project id, for events. */
  readonly #projectOf = new Map<string, string>();

  constructor(opts: RunnerOptions) {
    this.#o = { now: Date.now, startTimeoutMs: 60_000, events: undefined, ...opts };
    this.#q = projectQueries(opts.store.t);
  }

  /** Register the deployment job with the queue (before the queue starts). */
  registerJobs(): void {
    this.#o.jobs.register<{ deploymentId: string }>(DEPLOY_JOB, {
      concurrency: 4,
      onInterrupted: "retry",
      run: async ({ job, payload, signal, attempt }) => {
        const { store } = this.#o;
        const deployment = await store.run((db) =>
          this.#q.getDeployment(db, job.workspaceId, payload.deploymentId),
        );
        if (!deployment || !IN_PROGRESS.includes(deployment.state as DeploymentState)) return;
        const service = await store.run((db) =>
          this.#q.getService(db, job.workspaceId, deployment.serviceId),
        );
        if (!service) {
          await this.#setState(deployment, "failed", {
            finishedAt: this.#o.now(),
            error: "The app was removed.",
          });
          return;
        }
        await this.#run(service, deployment, signal, attempt > 1);
      },
      ended: async (job, outcome, message) => {
        const deploymentId = (job.payload as { deploymentId: string }).deploymentId;
        const deployment = await this.#o.store.run((db) =>
          this.#q.getDeployment(db, job.workspaceId, deploymentId),
        );
        if (!deployment || !IN_PROGRESS.includes(deployment.state as DeploymentState)) return;
        await this.#setState(deployment, outcome === "cancelled" ? "superseded" : "failed", {
          finishedAt: this.#o.now(),
          ...(outcome === "failed" && { error: `${message} Deploy again.` }),
        });
      },
    });
  }

  logDir(serviceId: string): string {
    return path.join(this.#o.logsDir, serviceId);
  }

  /** Create a deployment and queue it. */
  async deploy(
    service: ServiceRow,
    opts: { trigger: DeploymentRow["trigger"]; userId: string | null },
  ): Promise<DeploymentRow> {
    if (!service.plan) throw new Error("This service has no plan to deploy yet");
    await this.#cancel(service.id);
    this.#projectOf.set(service.id, service.projectId);
    const { store, jobs } = this.#o;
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
      // Same transaction: a deployment row never exists without the job that runs it.
      await jobs.enqueue(
        DEPLOY_JOB,
        { deploymentId: row.id },
        { workspaceId: row.workspaceId, key: service.id },
        db,
      );
      return row;
    });
    jobs.kick();
    this.#emitState(deployment);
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
    await this.#o.jobs.settled(serviceId, DEPLOY_JOB);
  }

  /** Live status of each service's app, from the supervisor. */
  async statuses(): Promise<Map<string, RuntimeStatus> | undefined> {
    const states = await this.#o.processStates();
    if (!states) return undefined;
    const map = new Map<string, RuntimeStatus>();
    for (const [id, p] of states) {
      map.set(id, p.state === "exited" ? "stopped" : p.state === "crashed" ? "crashed" : p.state);
    }
    for (const id of await this.#o.jobs.openKeys(DEPLOY_JOB)) {
      if (!map.has(id)) map.set(id, "starting");
    }
    return map;
  }

  /** The supervisor reported a process change: publish it, and record crashes. */
  async onProcessState(workspaceId: string, state: ProcessState): Promise<void> {
    const projectId = await this.#projectId(workspaceId, state.id);
    if (projectId) {
      this.#o.events?.emit("service.status_changed", workspaceId, {
        projectId,
        serviceId: state.id,
        status:
          state.state === "exited"
            ? "stopped"
            : state.state === "crashed"
              ? "crashed"
              : state.state,
      });
    }
    if (state.state !== "crashed") return;
    if ((await this.#o.jobs.open(state.id, DEPLOY_JOB)).length > 0) return;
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
   * After a daemon (re)start: deployments still in progress resume through their job (or fail if
   * the job is gone); running ones whose app is gone (e.g. after a reboot) are redeployed when
   * the service starts automatically.
   */
  async reconcile(workspaceId: string): Promise<void> {
    const { store } = this.#o;
    const live = await store.run((db) => this.#q.deploymentsInState(db, workspaceId, LIVE));
    await this.#startCrashed(workspaceId, new Set(live.map((d) => d.serviceId)));
    if (live.length === 0) return; // nothing to check: don't start the supervisor for nothing
    const resuming = await this.#o.jobs.openKeys(DEPLOY_JOB);
    const states = await this.#o.processStates();
    for (const d of live) {
      if (d.state !== "running") {
        if (resuming.has(d.serviceId)) continue;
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

  /**
   * "Start with the computer" also covers apps whose last run crashed (the cause may be gone after
   * a reboot). Apps the user stopped, or whose deployment failed, wait for the user.
   */
  async #startCrashed(workspaceId: string, live: ReadonlySet<string>): Promise<void> {
    const services = await this.#o.store.run((db) => this.#q.listServices(db, workspaceId));
    for (const service of services) {
      if (!service.autoStart || !service.plan || live.has(service.id)) continue;
      const [latest] = await this.#o.store.run((db) =>
        this.#q.listDeployments(db, workspaceId, service.id, 1),
      );
      if (latest?.state === "crashed") {
        await this.deploy(service, { trigger: "autostart", userId: null });
      }
    }
  }

  async #cancel(serviceId: string): Promise<void> {
    await this.#o.jobs.cancelKey(serviceId, DEPLOY_JOB);
  }

  async #projectId(workspaceId: string, serviceId: string): Promise<string | undefined> {
    const known = this.#projectOf.get(serviceId);
    if (known) return known;
    const service = await this.#o.store.run((db) => this.#q.getService(db, workspaceId, serviceId));
    if (service) this.#projectOf.set(serviceId, service.projectId);
    return service?.projectId;
  }

  #emitState(deployment: DeploymentRow): void {
    const events = this.#o.events;
    if (!events) return;
    void this.#projectId(deployment.workspaceId, deployment.serviceId).then((projectId) => {
      if (!projectId) return;
      events.emit("deployment.state_changed", deployment.workspaceId, {
        projectId,
        serviceId: deployment.serviceId,
        deploymentId: deployment.id,
        number: deployment.number,
        state: deployment.state as DeploymentState,
        error: deployment.error,
      });
    });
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

  async #run(
    service: ServiceRow,
    deployment: DeploymentRow,
    signal: AbortSignal,
    resumed = false,
  ): Promise<void> {
    this.#projectOf.set(service.id, service.projectId);
    const log = new LogWriter(this.logDir(service.id), { deploymentId: deployment.id });
    const { driver, store } = this.#o;
    const plan = deployment.plan;
    try {
      log.system(
        resumed
          ? `Deployment #${deployment.number} starts over: the engine restarted while it ran`
          : `Deployment #${deployment.number} started`,
      );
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
      if (signal.aborted && signal.reason instanceof JobInterruptedError) {
        // The daemon is stopping: leave the deployment in progress; its job runs it again.
        log.system("Paused: the engine is stopping. This deployment continues when it's back.");
        throw signal.reason;
      }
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
    this.#emitState(deployment);
  }
}

/** A failure with a message already fit for the user. */
class DeployError extends Error {}
class CancelledError extends Error {}
