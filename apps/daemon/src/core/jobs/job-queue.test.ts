import type { DomainEventOf } from "@selfhost/contracts";
import { createStore, jobQueries, openDatabase, type Store } from "@selfhost/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../events/event-bus.js";
import { JobInterruptedError, JobQueue, type JobQueueOptions } from "./job-queue.js";

const ws = { workspaceId: "ws" };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

async function until(check: () => boolean | Promise<boolean>, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("JobQueue", () => {
  let store: Store;
  const queues: JobQueue[] = [];
  const make = (opts: Partial<JobQueueOptions> = {}) => {
    const q = new JobQueue({ store, pollMs: 20, ...opts });
    queues.push(q);
    return q;
  };

  beforeEach(async () => {
    store = createStore(await openDatabase({ dialect: "sqlite", file: ":memory:" }));
  });
  afterEach(async () => {
    for (const q of queues.splice(0)) await q.stop(100);
    await store.close();
  });

  it("runs jobs, reports progress and emits updates", async () => {
    const events = new EventBus();
    const seen: DomainEventOf<"job.updated">[] = [];
    events.on("job.updated", (e) => void seen.push(e));
    const queue = make({ events });
    queue.register<{ n: number }>("double", {
      async run(ctx) {
        await ctx.progress({ doubled: ctx.payload.n * 2 });
      },
    });
    await queue.start();
    const job = await queue.enqueue("double", { n: 21 }, ws);
    await until(async () => (await queue.get(job.id))?.state === "succeeded");
    await events.idle();
    expect(await queue.get(job.id)).toMatchObject({ attempts: 1, progress: { doubled: 42 } });
    expect(seen.map((e) => e.state)).toEqual(["queued", "running", "running", "succeeded"]);
  });

  it("runs jobs with the same key one at a time, in order", async () => {
    const queue = make();
    const order: string[] = [];
    const gate = deferred();
    queue.register<{ id: string }>("step", {
      concurrency: 5,
      async run({ payload }) {
        order.push(`start:${payload.id}`);
        if (payload.id === "a") await gate.promise;
        order.push(`end:${payload.id}`);
      },
    });
    await queue.start();
    await queue.enqueue("step", { id: "a" }, { ...ws, key: "svc" });
    await queue.enqueue("step", { id: "b" }, { ...ws, key: "svc" });
    await queue.enqueue("step", { id: "c" }, { ...ws, key: "other" });
    await until(() => order.includes("end:c"));
    expect(order).not.toContain("start:b");
    gate.resolve();
    await queue.settled("svc");
    expect(order).toEqual(["start:a", "start:c", "end:c", "end:a", "start:b", "end:b"]);
  });

  it("retries failures with a delay, then fails with the last message", async () => {
    const queue = make();
    let runs = 0;
    queue.register("flaky", {
      maxAttempts: 2,
      retryDelayMs: () => 10,
      async run() {
        runs++;
        throw new Error(`failure ${runs}`);
      },
    });
    await queue.start();
    const job = await queue.enqueue("flaky", {}, ws);
    await until(async () => (await queue.get(job.id))?.state === "failed");
    expect(runs).toBe(2);
    expect(await queue.get(job.id)).toMatchObject({ attempts: 2, error: "failure 2" });
  });

  it("cancels queued and running jobs", async () => {
    const queue = make();
    const ended: string[] = [];
    queue.register("wait", {
      async run({ signal }) {
        await new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason as Error)),
        );
      },
      async ended(job, outcome) {
        ended.push(`${job.id}:${outcome}`);
      },
    });
    await queue.start();
    const running = await queue.enqueue("wait", {}, { ...ws, key: "k" });
    const queued = await queue.enqueue("wait", {}, { ...ws, key: "k" });
    await until(() => queue.isRunning("k"));
    await queue.cancelKey("k");
    expect((await queue.get(running.id))?.state).toBe("cancelled");
    expect((await queue.get(queued.id))?.state).toBe("cancelled");
    // `ended` is for jobs the handler never finished itself.
    expect(ended).toEqual([`${queued.id}:cancelled`]);
  });

  it("re-queues interrupted jobs on stop or restart when the handler allows it", async () => {
    const first = make();
    let sawInterrupt = false;
    const blocking = {
      onInterrupted: "retry" as const,
      async run({ signal }: { signal: AbortSignal }) {
        await new Promise<void>((_, reject) =>
          signal.addEventListener("abort", () => {
            sawInterrupt = signal.reason instanceof JobInterruptedError;
            reject(signal.reason as Error);
          }),
        );
      },
    };
    first.register("resumable", blocking);
    first.register("one-shot", { ...blocking, onInterrupted: "fail" as const });
    await first.start();
    const resumable = await first.enqueue("resumable", {}, ws);
    const oneShot = await first.enqueue("one-shot", {}, ws);
    await until(async () => (await first.get(oneShot.id))?.state === "running");
    await first.stop(20);
    expect(sawInterrupt).toBe(true);
    expect((await first.get(resumable.id))?.state).toBe("queued");
    expect(await first.get(oneShot.id)).toMatchObject({
      state: "failed",
      error: "The engine stopped while this was running.",
    });

    // A daemon that died without stopping leaves `running` rows; the next start recovers them.
    await store.run((db) => jobQueries(store.t).updateJob(db, resumable.id, { state: "running" }));
    const second = make();
    let resumed = 0;
    second.register("resumable", { onInterrupted: "retry", run: async () => void resumed++ });
    second.register("one-shot", { run: async () => {} });
    await second.start();
    await until(() => resumed === 1);
    expect((await second.get(oneShot.id))?.state).toBe("failed");
  });
});
