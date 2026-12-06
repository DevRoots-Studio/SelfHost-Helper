import { ORPCError } from "@orpc/server";
import type { Automation, Deployment, GitWatchMode, Schedule } from "@selfhost/contracts";
import crypto from "node:crypto";
import { ScheduleError } from "@selfhost/domain";
import type { AutomationRow, ServiceRow } from "@selfhost/db";
import type { Caller } from "../../gateway/access.js";
import type { DeploymentRunner } from "../projects/runtime/deployment-runner.js";
import { toDeployment } from "../projects/projects.service.js";
import type { AutomationStore } from "./automation-store.js";
import { WatchProblem, type GitRemote } from "./git-watch/git-remote.js";
import type { GitWatcher } from "./git-watch/git-watcher.js";
import type { Scheduler } from "./schedules/scheduler.js";
import { verifyWebhook, type WebhookVerdict } from "./webhooks/verify.js";
import type { SecretBox } from "../../core/secrets/secret-box.js";

const actor = (caller: Caller) => ({ userId: caller.userId, deviceId: caller.deviceId });

/** The engine computer's time zone, which schedules run in. */
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** Automatic deployments of a service: push-to-deploy (ADR-0034) and schedules (ADR-0048). */
export class AutomationService {
  constructor(
    private readonly a: AutomationStore,
    private readonly remote: GitRemote,
    private readonly watcher: GitWatcher,
    private readonly scheduler: Scheduler,
    private readonly runner: DeploymentRunner,
    private readonly secrets: SecretBox,
    private readonly onError: (error: unknown) => void = () => {},
  ) {}

  /** Make a webhook (or a new secret for it), or remove it. The secret is returned once. */
  async setWebhook(
    caller: Caller,
    input: { id: string; action: "create" | "rotate" | "remove" },
  ): Promise<{ automation: Automation; secret: string | null }> {
    const service = await this.#service(caller, input.id);
    const row = await this.a.row(caller.workspaceId, service.id);
    let secret: string | null = null;
    if (input.action === "remove") {
      await this.a.save(caller.workspaceId, service.id, {
        webhookId: null,
        webhookSecret: null,
        webhookLastAt: null,
      });
    } else {
      secret = crypto.randomBytes(32).toString("hex");
      await this.a.save(caller.workspaceId, service.id, {
        // A new secret keeps the address; a new webhook gets a new one.
        webhookId:
          input.action === "rotate" && row.webhookId
            ? row.webhookId
            : crypto.randomBytes(18).toString("base64url"),
        webhookSecret: this.secrets.encrypt(secret),
        ...(input.action === "create" && { webhookLastAt: null }),
      });
    }
    await this.a.audit(
      caller.workspaceId,
      `service.webhook_${input.action === "remove" ? "removed" : input.action === "rotate" ? "rotated" : "created"}`,
      service.id,
      {},
      actor(caller),
    );
    this.a.changed(service);
    return { automation: await this.get(caller, service.id), secret };
  }

  /**
   * A webhook delivery (ADR-0034), unauthenticated until its signature checks out. A push makes
   * the engine look at the remote now, exactly like "Check now", so the same rules decide what
   * happens (fast-forward only, deploy or wait for approval).
   */
  async deliver(
    webhookId: string,
    headers: Readonly<Record<string, string | undefined>>,
    body: Buffer,
  ): Promise<WebhookVerdict | { kind: "unknown" }> {
    const row = await this.a.store.run((db) => this.a.q.byWebhook(db, webhookId));
    if (!row?.webhookSecret) return { kind: "unknown" };
    let secret: string;
    try {
      secret = this.secrets.decrypt(row.webhookSecret);
    } catch {
      return { kind: "unauthorized" };
    }
    const verdict = verifyWebhook(headers, body, secret);
    if (verdict.kind === "unauthorized") return verdict;
    await this.a.save(row.workspaceId, row.serviceId, { webhookLastAt: this.a.now() });
    const service = await this.a.service(row.workspaceId, row.serviceId);
    if (service) this.a.changed(service);
    if (verdict.kind === "push" && row.gitMode !== "off") {
      // Answered at once; the check runs after (providers time out after ~10 s).
      void this.watcher.checkNow(row.workspaceId, row.serviceId).catch(this.onError);
    }
    return verdict;
  }

  async get(caller: Caller, id: string): Promise<Automation> {
    const service = await this.#service(caller, id);
    return this.#view(service, await this.a.row(caller.workspaceId, service.id));
  }

  async setGit(
    caller: Caller,
    input: { id: string; mode: GitWatchMode; branch: string | null; intervalMinutes: number },
  ): Promise<Automation> {
    const service = await this.#service(caller, input.id);
    const before = await this.a.row(caller.workspaceId, service.id);
    const retarget = before.gitBranch !== input.branch || before.gitMode !== input.mode;
    await this.a.store.tx(async (db) => {
      await this.a.save(
        caller.workspaceId,
        service.id,
        {
          gitMode: input.mode,
          gitBranch: input.branch,
          gitIntervalMinutes: input.intervalMinutes,
          // A new branch or mode starts over: nothing seen, nothing waiting, no backoff.
          ...(retarget && {
            gitSeenCommit: null,
            gitPending: null,
            gitError: null,
            gitFailures: 0,
          }),
          ...(input.mode === "off" && { gitLastCheckedAt: null }),
        },
        db,
      );
      await this.a.audit(
        caller.workspaceId,
        "automation.git_updated",
        service.id,
        { mode: input.mode, branch: input.branch, intervalMinutes: input.intervalMinutes },
        actor(caller),
        db,
      );
    });
    this.watcher.changed(service.id, input.mode);
    this.a.changed(service);
    return this.get(caller, service.id);
  }

  async setSchedule(
    caller: Caller,
    input: { id: string; schedule: Schedule | null },
  ): Promise<Automation> {
    const service = await this.#service(caller, input.id);
    await this.scheduler.cancel(service.id);
    try {
      await this.a.store.tx(async (db) => {
        await this.scheduler.set(caller.workspaceId, service.id, input.schedule, db);
        await this.a.audit(
          caller.workspaceId,
          "automation.schedule_updated",
          service.id,
          { schedule: input.schedule },
          actor(caller),
          db,
        );
      });
    } catch (error) {
      if (error instanceof ScheduleError) {
        throw new ORPCError("BAD_REQUEST", { message: error.message });
      }
      throw error;
    }
    this.a.changed(service);
    return this.get(caller, service.id);
  }

  async check(caller: Caller, id: string): Promise<Automation> {
    const service = await this.#service(caller, id);
    const row = await this.a.row(caller.workspaceId, service.id);
    if (row.gitMode === "off") {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "Turn on deploying from Git first.",
      });
    }
    await this.watcher.checkNow(caller.workspaceId, service.id);
    return this.get(caller, service.id);
  }

  async deployPending(caller: Caller, id: string): Promise<Deployment> {
    const service = await this.#service(caller, id);
    if (!service.plan) {
      throw new ORPCError("PRECONDITION_FAILED", { message: "This app has no start command yet." });
    }
    const row = await this.a.row(caller.workspaceId, service.id);
    let revision;
    try {
      const target = await this.remote.target(service.source.path, row.gitBranch);
      revision = await this.remote.fastForward(target);
    } catch (error) {
      if (error instanceof WatchProblem) {
        await this.a.save(caller.workspaceId, service.id, { gitError: error.message });
        this.a.changed(service);
        throw new ORPCError("PRECONDITION_FAILED", { message: error.message });
      }
      throw error;
    }
    const deployment = await this.runner.deploy(service, {
      trigger: "git",
      userId: caller.userId,
      revision,
    });
    await this.a.save(caller.workspaceId, service.id, {
      gitPending: null,
      gitError: null,
      gitSeenCommit: revision.commit,
    });
    await this.a.audit(
      caller.workspaceId,
      "service.deployed",
      service.id,
      { number: deployment.number, commit: revision.commit },
      actor(caller),
    );
    this.a.changed(service);
    return toDeployment(deployment);
  }

  async #service(caller: Caller, id: string): Promise<ServiceRow> {
    const service = await this.a.service(caller.workspaceId, id);
    if (!service) throw new ORPCError("NOT_FOUND", { message: "App not found" });
    return service;
  }

  async #view(service: ServiceRow, row: AutomationRow): Promise<Automation> {
    const target = await this.remote
      .target(service.source.path, row.gitBranch)
      .catch(() => undefined);
    const on = row.gitMode !== "off";
    return {
      serviceId: service.id,
      git: {
        mode: row.gitMode as GitWatchMode,
        branch: row.gitBranch,
        intervalMinutes: row.gitIntervalMinutes,
        tracking: target ? `${target.remote}/${target.branch}` : null,
        lastCheckedAt: on ? row.gitLastCheckedAt : null,
        nextCheckAt: on ? this.watcher.nextCheckAt(service.id) : null,
        error: on ? row.gitError : null,
        pending: on && row.gitMode === "notify" ? row.gitPending : null,
        webhook: row.webhookId
          ? { path: `/hooks/${row.webhookId}`, lastDeliveryAt: row.webhookLastAt }
          : null,
      },
      schedule: {
        schedule: row.schedule,
        timeZone: timeZone(),
        nextRunAt: row.schedule ? row.scheduleNextRunAt : null,
        lastRunAt: row.scheduleLastRunAt,
        lastResult: row.schedule ? row.scheduleLastResult : null,
      },
    };
  }
}
