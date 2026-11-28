import { and, asc, eq, inArray, isNotNull, lt, lte, notInArray } from "drizzle-orm";
import type { Db, Tables } from "../core/store.js";

export type JobState = "queued" | "running" | "succeeded" | "failed" | "cancelled";

/** Finished states: the job will not run again. */
export const JOB_DONE: readonly JobState[] = ["succeeded", "failed", "cancelled"];

export interface JobRow {
  id: string;
  workspaceId: string;
  type: string;
  key: string | null;
  payload: Record<string, unknown>;
  state: JobState;
  attempts: number;
  maxAttempts: number;
  progress: Record<string, unknown> | null;
  error: string | null;
  runAfter: number;
  leaseUntil: number | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export type JobPatch = Partial<
  Pick<
    JobRow,
    | "state"
    | "attempts"
    | "progress"
    | "error"
    | "runAfter"
    | "leaseUntil"
    | "startedAt"
    | "finishedAt"
  >
>;

/**
 * The job queue's storage (ADR-0023). Jobs are not filtered by workspace: the one worker pool of
 * a daemon serves its one workspace (ADR-0004); `workspaceId` is kept for audit and handlers.
 */
export function jobQueries(t: Tables) {
  const row = (r: typeof t.jobs.$inferSelect): JobRow => ({ ...r, state: r.state as JobState });
  return {
    async insertJob(db: Db, job: JobRow): Promise<void> {
      await db.insert(t.jobs).values(job);
    },

    async getJob(db: Db, id: string): Promise<JobRow | undefined> {
      const [r] = await db.select().from(t.jobs).where(eq(t.jobs.id, id));
      return r && row(r);
    },

    async updateJob(db: Db, id: string, patch: JobPatch): Promise<void> {
      await db.update(t.jobs).set(patch).where(eq(t.jobs.id, id));
    },

    /** Queued jobs that may start now, oldest first. */
    async dueJobs(db: Db, now: number, limit: number): Promise<JobRow[]> {
      const rows = await db
        .select()
        .from(t.jobs)
        .where(and(eq(t.jobs.state, "queued"), lte(t.jobs.runAfter, now)))
        .orderBy(asc(t.jobs.runAfter), asc(t.jobs.createdAt))
        .limit(limit);
      return rows.map(row);
    },

    /** The earliest time a queued job becomes due (to sleep until then). */
    async nextRunAfter(db: Db): Promise<number | undefined> {
      const [r] = await db
        .select({ runAfter: t.jobs.runAfter })
        .from(t.jobs)
        .where(eq(t.jobs.state, "queued"))
        .orderBy(asc(t.jobs.runAfter))
        .limit(1);
      return r?.runAfter;
    },

    async jobsInState(db: Db, states: readonly JobState[]): Promise<JobRow[]> {
      const rows = await db
        .select()
        .from(t.jobs)
        .where(inArray(t.jobs.state, [...states]))
        .orderBy(asc(t.jobs.createdAt));
      return rows.map(row);
    },

    /** Jobs with this key that haven't finished. */
    async openJobsForKey(db: Db, key: string, type?: string): Promise<JobRow[]> {
      const rows = await db
        .select()
        .from(t.jobs)
        .where(
          and(
            eq(t.jobs.key, key),
            notInArray(t.jobs.state, [...JOB_DONE]),
            ...(type ? [eq(t.jobs.type, type)] : []),
          ),
        )
        .orderBy(asc(t.jobs.createdAt));
      return rows.map(row);
    },

    /** Forget finished jobs older than `before`. */
    async pruneFinished(db: Db, before: number): Promise<void> {
      await db
        .delete(t.jobs)
        .where(
          and(
            inArray(t.jobs.state, [...JOB_DONE]),
            isNotNull(t.jobs.finishedAt),
            lt(t.jobs.finishedAt, before),
          ),
        );
    },
  };
}

export type JobQueries = ReturnType<typeof jobQueries>;
