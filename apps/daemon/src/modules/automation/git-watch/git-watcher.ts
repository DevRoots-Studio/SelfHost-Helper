import { nextCheckDelay, pollMinutes } from "@selfhost/domain";
import type { AutomationPatch, AutomationRow, ServiceRow } from "@selfhost/db";
import type { AutomationStore } from "../automation-store.js";
import { checkTarget, type CheckOutcome } from "./check.js";
import { WatchProblem, type GitRemote, type WatchTarget } from "./git-remote.js";

export interface GitWatcherOptions {
  automation: AutomationStore;
  remote: GitRemote;
  random?: () => number;
  /** After a start, first checks are spread over this long (default 30 s). */
  startSpreadMs?: number;
  onError?(error: unknown): void;
}

interface Member {
  row: AutomationRow;
  service: ServiceRow;
}

/**
 * Push-to-deploy by polling (ADR-0034). Each watched service has a next-check time (its interval
 * with jitter, longer while checks fail); when one is due, every service following the same
 * remote branch is checked with it, so a shared repository is asked once. Checks run one at a
 * time, so two never pull into the same folder at once.
 */
export class GitWatcher {
  readonly #a: AutomationStore;
  readonly #remote: GitRemote;
  readonly #random: () => number;
  readonly #spread: number;
  readonly #onError: (error: unknown) => void;
  /** service id → when it's checked next (epoch ms). */
  readonly #due = new Map<string, number>();
  #workspaceId: string | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #chain: Promise<unknown> = Promise.resolve();
  #stopped = true;

  constructor(opts: GitWatcherOptions) {
    this.#a = opts.automation;
    this.#remote = opts.remote;
    this.#random = opts.random ?? Math.random;
    this.#spread = opts.startSpreadMs ?? 30_000;
    this.#onError = opts.onError ?? (() => {});
  }

  /** Start watching the workspace's services; ones that were due while the engine was off go soon. */
  async start(workspaceId: string): Promise<void> {
    this.#workspaceId = workspaceId;
    this.#stopped = false;
    const now = this.#a.now();
    const rows = await this.#a.store.run((db) => this.#a.q.listActive(db, workspaceId));
    for (const row of rows) {
      if (row.gitMode === "off") continue;
      const soon = now + Math.round(this.#random() * this.#spread);
      const next =
        row.gitLastCheckedAt === null
          ? soon
          : row.gitLastCheckedAt +
            nextCheckDelay(
              pollMinutes(row.gitIntervalMinutes, row.webhookLastAt, now),
              row.gitFailures,
              () => 0.5,
            );
      this.#due.set(row.serviceId, Math.max(soon, next));
    }
    this.#arm();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** When the service is checked next; null when it isn't watched. */
  nextCheckAt(serviceId: string): number | null {
    return this.#due.get(serviceId) ?? null;
  }

  /** A service's settings changed: check it right away, or stop watching it. */
  changed(serviceId: string, mode: string): void {
    if (mode === "off") this.#due.delete(serviceId);
    else this.#due.set(serviceId, this.#a.now());
    this.#arm();
  }

  forget(serviceIds: readonly string[]): void {
    for (const id of serviceIds) this.#due.delete(id);
  }

  /** Check a service (and those sharing its remote branch) now; resolves when done. */
  checkNow(workspaceId: string, serviceId: string): Promise<void> {
    return this.#serial(() => this.#check(workspaceId, new Set([serviceId]))).finally(() =>
      this.#arm(),
    );
  }

  /** Wait for checks in progress (tests). */
  async idle(): Promise<void> {
    await this.#chain;
  }

  // ---- internals --------------------------------------------------------------------------

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.catch(() => undefined).then(work);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  #arm(): void {
    if (this.#stopped) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#due.size === 0) return;
    const first = Math.min(...this.#due.values());
    // Timers can't wait longer than ~24 days; re-arm in steps.
    const wait = Math.min(Math.max(0, first - this.#a.now()), 6 * 3600_000);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      const workspaceId = this.#workspaceId;
      if (!workspaceId) return;
      const now = this.#a.now();
      const due = new Set([...this.#due].filter(([, at]) => at <= now).map(([id]) => id));
      void this.#serial(() => (due.size ? this.#check(workspaceId, due) : Promise.resolve()))
        .catch((error: unknown) => this.#onError(error))
        .finally(() => this.#arm());
    }, wait);
    this.#timer.unref?.();
  }

  async #check(workspaceId: string, due: ReadonlySet<string>): Promise<void> {
    const rows = (await this.#a.store.run((db) => this.#a.q.listActive(db, workspaceId))).filter(
      (r) => r.gitMode !== "off",
    );
    for (const id of due) {
      if (!rows.some((r) => r.serviceId === id)) this.#due.delete(id);
    }
    // Every watched service's remote branch, to check each one once with all who follow it.
    const groups = new Map<string, { target: WatchTarget; members: Member[] }>();
    for (const row of rows) {
      const service = await this.#a.service(workspaceId, row.serviceId);
      if (!service) {
        this.#due.delete(row.serviceId);
        continue;
      }
      let target: WatchTarget;
      try {
        target = await this.#remote.target(service.source.path, row.gitBranch);
      } catch (error) {
        if (!(error instanceof WatchProblem)) throw error;
        if (due.has(row.serviceId)) {
          await this.#apply({ row, service }, { kind: "unreachable", error: error.message });
        }
        continue;
      }
      const key = JSON.stringify([target.top, target.remote, target.branch]);
      const group = groups.get(key) ?? { target, members: [] };
      group.members.push({ row, service });
      groups.set(key, group);
    }
    for (const { target, members } of groups.values()) {
      if (!members.some((m) => due.has(m.row.serviceId))) continue;
      const outcomes = await checkTarget(
        this.#remote,
        target,
        members.map((m) => ({
          serviceId: m.row.serviceId,
          mode: m.row.gitMode === "deploy" ? "deploy" : "notify",
          pending: m.row.gitPending,
        })),
      );
      for (const member of members) {
        const outcome = outcomes.get(member.row.serviceId);
        if (outcome) await this.#apply(member, outcome, target);
      }
    }
  }

  /** Record what a check found, deploy what was pulled, and plan the next check. */
  async #apply({ row, service }: Member, outcome: CheckOutcome, target?: WatchTarget) {
    const now = this.#a.now();
    const tracking = target ? `${target.remote}/${target.branch}` : undefined;
    const patch: AutomationPatch = { gitLastCheckedAt: now };
    let failures = 0;
    switch (outcome.kind) {
      case "current":
        Object.assign(patch, { gitError: null, gitPending: null });
        break;
      case "pending":
        Object.assign(patch, { gitError: null, gitPending: outcome.pending });
        if (row.gitSeenCommit !== outcome.remoteCommit) {
          await this.#a.audit(service.workspaceId, "automation.git_pending", service.id, {
            commit: outcome.pending.latest.commit,
            count: outcome.pending.count,
            branch: tracking,
          });
        }
        break;
      case "pulled": {
        const result = await this.#a
          .deploy(service, "git", outcome.revision)
          .catch((error: unknown) => ({
            skipped: `Pulled, but couldn't deploy: ${error instanceof Error ? error.message : String(error)}`,
          }));
        Object.assign(patch, {
          gitError: "skipped" in result ? result.skipped : null,
          gitPending: null,
        });
        await this.#a.audit(service.workspaceId, "automation.git_deployed", service.id, {
          commit: outcome.revision.commit,
          branch: tracking,
          ...result,
        });
        break;
      }
      case "blocked":
        Object.assign(patch, { gitError: outcome.error, gitPending: null });
        if (row.gitError !== outcome.error || row.gitSeenCommit !== outcome.remoteCommit) {
          await this.#a.audit(service.workspaceId, "automation.git_blocked", service.id, {
            commit: outcome.remoteCommit,
            branch: tracking,
            error: outcome.error,
          });
        }
        break;
      case "unreachable":
        failures = row.gitFailures + 1;
        patch.gitError = outcome.error;
        break;
    }
    patch.gitFailures = failures;
    if ("remoteCommit" in outcome) patch.gitSeenCommit = outcome.remoteCommit;
    await this.#a.save(service.workspaceId, service.id, patch);
    // With a working webhook, polling is only a safety net (ADR-0034).
    const minutes = pollMinutes(row.gitIntervalMinutes, row.webhookLastAt, now);
    this.#due.set(service.id, now + nextCheckDelay(minutes, failures, this.#random));
    this.#a.changed(service);
  }
}
