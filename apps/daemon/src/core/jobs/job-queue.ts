import {
  jobQueries,
  uuidv7,
  type Db,
  type JobPatch,
  type JobQueries,
  type JobRow,
  type JobState,
  type Store,
} from "@selfhost/db";
import type { EventBus } from "../events/event-bus.js";

export interface JobContext<P> {
  job: Readonly<JobRow>;
  payload: P;
  /** 1 on the first run; higher after a retry or a restart. */
  attempt: number;
  /** Aborted when the job is cancelled or the daemon shuts down. */
  signal: AbortSignal;
  /** Record progress (shown to clients through `job.updated`). */
  progress(progress: Record<string, unknown>): Promise<void>;
}

export interface JobHandler<P = Record<string, unknown>> {
  run(ctx: JobContext<P>): Promise<void>;
  /** How many jobs of this type run at once (default 2). */
  concurrency?: number;
  /** Runs after a failure, up to this many in total (default 1 = no retry). */
  maxAttempts?: number;
  /** Wait before retry number `attempt` (default 2 s, 4 s, 8 s … up to 1 min). */
  retryDelayMs?(attempt: number): number;
  /**
   * A job still running when the daemon stopped: `retry` runs it again from the start (the
   * handler must be safe to repeat), `fail` gives up (default).
   */
  onInterrupted?: "retry" | "fail";
  /**
   * The queue ended the job without `run` finishing it: cancelled before it started, or given up
   * after an interruption. Lets the owner of the work record that (e.g. a deployment's state).
   */
  ended?(job: Readonly<JobRow>, outcome: "cancelled" | "failed", message: string): Promise<void>;
}

export interface EnqueueOptions {
  workspaceId: string;
  /** Jobs sharing a key run one at a time, in order (e.g. a service id). */
  key?: string;
  /** Not before this time (epoch ms). */
  runAfter?: number;
}

export interface JobQueueOptions {
  store: Store;
  events?: EventBus;
  /** Jobs running at once across all types (default 4). */
  concurrency?: number;
  /** Look for due jobs at least this often (default 1 s). */
  pollMs?: number;
  /** A running job's lease, renewed at half this interval (default 30 s). */
  leaseMs?: number;
  /** Keep finished jobs this long (default 7 days). */
  retainMs?: number;
  now?: () => number;
  onError?(error: unknown): void;
}

interface Running {
  job: JobRow;
  controller: AbortController;
  done: Promise<void>;
}

const INTERRUPTED = "The engine stopped while this was running.";
/** A job that keeps taking the daemon down isn't retried forever. */
const MAX_INTERRUPTIONS = 3;

/** The abort reason when a job is cancelled. */
export class JobCancelledError extends Error {}
/** The abort reason when the daemon stops: the job will be re-queued or failed, not cancelled. */
export class JobInterruptedError extends Error {}

/**
 * Durable background jobs in the database (ADR-0023). One worker pool per daemon: jobs are leased
 * by flipping `queued` → `running`, honouring global, per-type and per-key limits; after a restart,
 * jobs left `running` are re-queued or failed according to their handler.
 */
export class JobQueue {
  readonly #store: Store;
  readonly #q: JobQueries;
  readonly #events: EventBus | undefined;
  readonly #handlers = new Map<string, JobHandler<never>>();
  readonly #running = new Map<string, Running>();
  readonly #o: Required<Omit<JobQueueOptions, "store" | "events">>;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #ticking: Promise<void> | undefined;
  #again = false;
  #started = false;
  #stopping = false;

  constructor(opts: JobQueueOptions) {
    this.#store = opts.store;
    this.#q = jobQueries(opts.store.t);
    this.#events = opts.events;
    this.#o = {
      concurrency: 4,
      pollMs: 1000,
      leaseMs: 30_000,
      retainMs: 7 * 24 * 3600_000,
      now: Date.now,
      onError: () => {},
      ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)),
    } as Required<Omit<JobQueueOptions, "store" | "events">>;
  }

  register<P>(type: string, handler: JobHandler<P>): void {
    if (this.#handlers.has(type)) throw new Error(`Job type ${type} is already registered`);
    this.#handlers.set(type, handler as JobHandler<never>);
    this.#kick();
  }

  /**
   * Queue a job. Pass `db` to enqueue inside the caller's transaction (the job then exists only
   * if the transaction commits); call {@link kick} after it commits.
   */
  async enqueue(
    type: string,
    payload: Record<string, unknown>,
    opts: EnqueueOptions,
    db?: Db,
  ): Promise<JobRow> {
    const now = this.#o.now();
    const job: JobRow = {
      id: uuidv7(),
      workspaceId: opts.workspaceId,
      type,
      key: opts.key ?? null,
      payload,
      state: "queued",
      attempts: 0,
      maxAttempts: this.#handlers.get(type)?.maxAttempts ?? 1,
      progress: null,
      error: null,
      runAfter: opts.runAfter ?? now,
      leaseUntil: null,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
    };
    if (db) {
      await this.#q.insertJob(db, job);
    } else {
      await this.#store.run((d) => this.#q.insertJob(d, job));
      this.#kick();
    }
    this.#emit(job);
    return job;
  }

  /** Look for due jobs now (after enqueueing inside a transaction). */
  kick(): void {
    this.#kick();
  }

  async get(id: string): Promise<JobRow | undefined> {
    return this.#store.run((db) => this.#q.getJob(db, id));
  }

  /** Jobs with this key (and type) that haven't finished. */
  async open(key: string, type?: string): Promise<JobRow[]> {
    return this.#store.run((db) => this.#q.openJobsForKey(db, key, type));
  }

  /** Keys of the unfinished jobs of a type (e.g. services with a deployment in progress). */
  async openKeys(type: string): Promise<Set<string>> {
    const jobs = await this.#store.run((db) => this.#q.jobsInState(db, ["queued", "running"]));
    return new Set(jobs.filter((j) => j.type === type && j.key).map((j) => j.key!));
  }

  /** Whether a job with this key is running right now in this daemon. */
  isRunning(key: string): boolean {
    for (const r of this.#running.values()) if (r.job.key === key) return true;
    return false;
  }

  /** Cancel a job: a queued one never starts, a running one is aborted and awaited. */
  async cancel(id: string): Promise<void> {
    const running = this.#running.get(id);
    if (running) {
      running.controller.abort(new JobCancelledError("Cancelled"));
      await running.done;
      return;
    }
    const job = await this.get(id);
    if (job?.state !== "queued") return;
    await this.#finish(job, "cancelled", { error: null });
    await this.#ended(job, "cancelled", "Cancelled");
  }

  /** Cancel every unfinished job with this key (and type). */
  async cancelKey(key: string, type?: string): Promise<void> {
    for (const job of await this.open(key, type)) await this.cancel(job.id);
  }

  /** Resolves once no job with this key is queued or running (tests, shutdown). */
  async settled(key: string, type?: string): Promise<void> {
    while ((await this.open(key, type)).length > 0) {
      await new Promise((r) => setTimeout(r, 25));
    }
  }

  /** Recover jobs interrupted by the last shutdown, then start working. */
  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#stopping = false;
    await this.#recover();
    await this.#store.run((db) => this.#q.pruneFinished(db, this.#o.now() - this.#o.retainMs));
    this.#kick();
  }

  /**
   * Stop leasing jobs; give running ones `graceMs` to finish, then abort them. Aborted jobs are
   * handled as interrupted (re-queued or failed) right away, so nothing is left half-way.
   */
  async stop(graceMs = 5000): Promise<void> {
    this.#stopping = true;
    if (this.#timer) clearTimeout(this.#timer);
    await this.#ticking;
    const all = () => Promise.all([...this.#running.values()].map((r) => r.done));
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), graceMs).unref());
    if ((await Promise.race([all(), timeout])) === "timeout") {
      for (const r of this.#running.values())
        r.controller.abort(new JobInterruptedError(INTERRUPTED));
      await all();
    }
    this.#started = false;
  }

  // ---- internals ---------------------------------------------------------------------------

  #kick(): void {
    if (!this.#started || this.#stopping) return;
    if (this.#ticking) {
      this.#again = true;
      return;
    }
    if (this.#timer) clearTimeout(this.#timer);
    this.#ticking = this.#tick()
      .catch((error: unknown) => this.#o.onError(error))
      .finally(() => {
        this.#ticking = undefined;
        if (this.#again) {
          this.#again = false;
          this.#kick();
        } else {
          this.#schedule();
        }
      });
  }

  #schedule(): void {
    if (!this.#started || this.#stopping) return;
    this.#timer = setTimeout(() => this.#kick(), this.#o.pollMs);
    this.#timer.unref();
  }

  async #tick(): Promise<void> {
    const free = this.#o.concurrency - this.#running.size;
    if (free <= 0) return;
    const due = await this.#store.run((db) => this.#q.dueJobs(db, this.#o.now(), 100));
    const busyKeys = new Set([...this.#running.values()].map((r) => r.job.key).filter(Boolean));
    let started = 0;
    for (const job of due) {
      if (started >= free || this.#stopping) break;
      const handler = this.#handlers.get(job.type);
      if (!handler) continue; // registered later (or by a newer version): leave it queued
      if (job.key && busyKeys.has(job.key)) continue;
      const ofType = [...this.#running.values()].filter((r) => r.job.type === job.type).length;
      if (ofType >= (handler.concurrency ?? 2)) continue;
      const claimed = await this.#claim(job);
      if (!claimed) continue;
      if (job.key) busyKeys.add(job.key);
      started++;
      this.#launch(claimed, handler);
    }
  }

  async #claim(job: JobRow): Promise<JobRow | undefined> {
    const now = this.#o.now();
    const claimed = await this.#store.tx(async (db) => {
      const fresh = await this.#q.getJob(db, job.id);
      if (fresh?.state !== "queued") return undefined;
      const patch: JobPatch = {
        state: "running",
        attempts: fresh.attempts + 1,
        startedAt: now,
        leaseUntil: now + this.#o.leaseMs,
      };
      await this.#q.updateJob(db, job.id, patch);
      return { ...fresh, ...patch } as JobRow;
    });
    if (claimed) this.#emit(claimed);
    return claimed;
  }

  #launch(job: JobRow, handler: JobHandler<never>): void {
    const controller = new AbortController();
    const lease = setInterval(() => {
      void this.#store
        .run((db) => this.#q.updateJob(db, job.id, { leaseUntil: this.#o.now() + this.#o.leaseMs }))
        .catch((error: unknown) => this.#o.onError(error));
    }, this.#o.leaseMs / 2);
    lease.unref();
    const ctx: JobContext<never> = {
      job,
      payload: job.payload as never,
      attempt: job.attempts,
      signal: controller.signal,
      progress: async (progress) => {
        job.progress = progress;
        await this.#store.run((db) => this.#q.updateJob(db, job.id, { progress }));
        this.#emit(job);
      },
    };
    const done = (async () => {
      try {
        await handler.run(ctx);
        if (controller.signal.aborted) throw controller.signal.reason;
        await this.#finish(job, "succeeded", { error: null });
      } catch (error) {
        await this.#settleFailure(job, handler, controller.signal, error);
      }
    })()
      .catch((error: unknown) => this.#o.onError(error))
      .finally(() => {
        clearInterval(lease);
        this.#running.delete(job.id);
        this.#kick();
      });
    this.#running.set(job.id, { job, controller, done });
  }

  async #settleFailure(
    job: JobRow,
    handler: JobHandler<never>,
    signal: AbortSignal,
    error: unknown,
  ): Promise<void> {
    if (signal.aborted && signal.reason instanceof JobCancelledError) {
      await this.#finish(job, "cancelled", { error: null });
      return;
    }
    if (signal.aborted && signal.reason instanceof JobInterruptedError) {
      await this.#interrupted(job, handler);
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    if (job.attempts < job.maxAttempts) {
      const delay =
        handler.retryDelayMs?.(job.attempts) ?? Math.min(60_000, 1000 * 2 ** job.attempts);
      await this.#update(job, {
        state: "queued",
        error: message,
        runAfter: this.#o.now() + delay,
        leaseUntil: null,
      });
      return;
    }
    await this.#finish(job, "failed", { error: message });
  }

  async #recover(): Promise<void> {
    // The data-dir lock guarantees no other daemon holds these: every `running` job is orphaned.
    const orphans = await this.#store.run((db) => this.#q.jobsInState(db, ["running"]));
    for (const job of orphans) {
      const handler = this.#handlers.get(job.type);
      await this.#interrupted(job, handler);
    }
  }

  async #interrupted(job: JobRow, handler: JobHandler<never> | undefined): Promise<void> {
    const retry =
      handler?.onInterrupted === "retry" && job.attempts < job.maxAttempts + MAX_INTERRUPTIONS;
    if (retry) {
      await this.#update(job, { state: "queued", leaseUntil: null, runAfter: this.#o.now() });
      return;
    }
    await this.#finish(job, "failed", { error: INTERRUPTED });
    await this.#ended(job, "failed", INTERRUPTED);
  }

  async #ended(job: JobRow, outcome: "cancelled" | "failed", message: string): Promise<void> {
    await this.#handlers
      .get(job.type)
      ?.ended?.(job, outcome, message)
      .catch((error: unknown) => this.#o.onError(error));
  }

  async #finish(job: JobRow, state: JobState, patch: JobPatch): Promise<void> {
    await this.#update(job, { ...patch, state, leaseUntil: null, finishedAt: this.#o.now() });
  }

  async #update(job: JobRow, patch: JobPatch): Promise<void> {
    Object.assign(job, patch);
    await this.#store.run((db) => this.#q.updateJob(db, job.id, patch));
    this.#emit(job);
  }

  #emit(job: JobRow): void {
    this.#events?.emit("job.updated", job.workspaceId, {
      jobId: job.id,
      jobType: job.type,
      key: job.key,
      state: job.state,
      progress: job.progress,
      error: job.error,
    });
  }
}
