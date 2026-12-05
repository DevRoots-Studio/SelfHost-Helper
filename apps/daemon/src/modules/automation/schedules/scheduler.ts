import type { Schedule } from "@selfhost/contracts";
import { nextRun, validateSchedule } from "@selfhost/domain";
import type { Db } from "@selfhost/db";
import type { JobQueue } from "../../../core/jobs/job-queue.js";
import type { AutomationStore } from "../automation-store.js";

/** The job that runs one scheduled redeploy, due at its time (ADR-0023, ADR-0047). */
export const SCHEDULE_JOB = "automation.schedule";

interface SchedulePayload {
  serviceId: string;
  /** The run this job is for; a job whose run was replaced does nothing. */
  at: number;
}

const keyOf = (serviceId: string) => `schedule:${serviceId}`;

/**
 * Scheduled redeploys (ADR-0047). The next run of each schedule is a queued job, due at its time,
 * so it survives restarts like any job. A run missed while the engine was off is simply overdue:
 * it runs once when the engine is back, and the one after is counted from then, so a week away
 * doesn't bring a burst of redeploys.
 */
export class Scheduler {
  constructor(
    private readonly a: AutomationStore,
    private readonly jobs: JobQueue,
  ) {}

  /** Register the job with the queue (before the queue starts). */
  registerJobs(): void {
    this.jobs.register<SchedulePayload>(SCHEDULE_JOB, {
      concurrency: 2,
      // Safe to repeat: a run that already moved its schedule on finds `at` replaced.
      onInterrupted: "retry",
      run: ({ job, payload }) => this.#run(job.workspaceId, payload),
    });
  }

  /**
   * Replace a service's schedule (null clears it) and queue its next run. Returns that run's
   * time; throws a ScheduleError for a schedule that never runs.
   */
  async set(workspaceId: string, serviceId: string, schedule: Schedule | null, db: Db) {
    // A schedule that never runs (30 February) is refused, not saved silently.
    const next = schedule ? validateSchedule(schedule, this.a.now()) : null;
    await this.a.save(
      workspaceId,
      serviceId,
      { schedule, scheduleNextRunAt: next, scheduleLastResult: null },
      db,
    );
    if (next !== null) await this.#enqueue(workspaceId, serviceId, next, db);
    return next;
  }

  /** Cancel a service's queued run (before {@link set}, outside its transaction). */
  async cancel(serviceId: string): Promise<void> {
    await this.jobs.cancelKey(keyOf(serviceId), SCHEDULE_JOB);
  }

  /** At startup: queue a run for any schedule that lost its job (e.g. pruned after a failure). */
  async reconcile(workspaceId: string): Promise<void> {
    const rows = await this.a.store.run((db) => this.a.q.listActive(db, workspaceId));
    for (const row of rows) {
      if (!row.schedule) continue;
      if ((await this.jobs.open(keyOf(row.serviceId), SCHEDULE_JOB)).length > 0) continue;
      const at = row.scheduleNextRunAt ?? nextRun(row.schedule, this.a.now());
      if (at === null) continue;
      await this.a.store.tx(async (db) => {
        await this.a.save(workspaceId, row.serviceId, { scheduleNextRunAt: at }, db);
        await this.#enqueue(workspaceId, row.serviceId, at, db);
      });
      this.jobs.kick();
    }
  }

  async #enqueue(workspaceId: string, serviceId: string, at: number, db: Db): Promise<void> {
    await this.jobs.enqueue(
      SCHEDULE_JOB,
      { serviceId, at },
      { workspaceId, key: keyOf(serviceId), runAfter: at },
      db,
    );
  }

  async #run(workspaceId: string, { serviceId, at }: SchedulePayload): Promise<void> {
    const row = await this.a.store.run((db) => this.a.q.get(db, workspaceId, serviceId));
    if (!row?.schedule || row.scheduleNextRunAt !== at) return;
    const service = await this.a.service(workspaceId, serviceId);
    if (!service) return;
    const now = this.a.now();
    // Counted from now, not from `at`: runs missed while the engine was off run once.
    const next = nextRun(row.schedule, now);
    await this.a.store.tx(async (db) => {
      await this.a.save(
        workspaceId,
        serviceId,
        { scheduleLastRunAt: now, scheduleNextRunAt: next, scheduleLastResult: null },
        db,
      );
      if (next !== null) await this.#enqueue(workspaceId, serviceId, next, db);
    });
    const result = await this.a.deploy(service, "schedule").catch((error: unknown) => ({
      skipped: `Couldn't redeploy: ${error instanceof Error ? error.message : String(error)}`,
    }));
    await this.a.save(workspaceId, serviceId, {
      scheduleLastResult: "skipped" in result ? result.skipped : null,
    });
    await this.a.audit(workspaceId, "automation.schedule_ran", serviceId, {
      ...result,
      late: now - at > 60_000 ? now - at : undefined,
    });
    this.a.changed(service);
  }
}
