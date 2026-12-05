import type { Plan } from "@selfhost/contracts";
import {
  automationQueries,
  createStore,
  openDatabase,
  projectQueries,
  type ServiceRow,
  type Store,
} from "@selfhost/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { JobQueue } from "../../../core/jobs/job-queue.js";
import type { DeploymentRunner } from "../../projects/runtime/deployment-runner.js";
import { AutomationStore } from "../automation-store.js";
import { SCHEDULE_JOB, Scheduler } from "./scheduler.js";

const plan: Plan = {
  detector: "node",
  confidence: 1,
  install: [],
  build: [],
  start: { command: "node", args: ["server.js"] },
  workdir: ".",
  ports: [],
  env: [],
  notes: [],
};

const at = (iso: string) => new Date(iso).getTime();
const iso = (ms: number | null | undefined) => (ms == null ? ms : new Date(ms).toISOString());

async function until(check: () => Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 15));
  }
}

const originalTz = process.env.TZ;
beforeAll(() => {
  process.env.TZ = "UTC";
});
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

describe("Scheduler on the job queue", () => {
  let store: Store;
  let now: number;
  let deploys: string[];
  const queues: JobQueue[] = [];
  const service: ServiceRow = {
    id: "svc",
    workspaceId: "ws",
    projectId: "proj",
    name: "app",
    kind: "web",
    driver: "native",
    source: { type: "localPath", path: "/srv/app" },
    plan,
    restartPolicy: "never",
    autoStart: false,
    limits: null,
    port: null,
    createdAt: 0,
    updatedAt: 0,
  };

  beforeEach(async () => {
    store = createStore(await openDatabase({ dialect: "sqlite", file: ":memory:" }));
    now = at("2026-12-07T10:00:00Z"); // a Monday
    deploys = [];
    await store.run((db) => projectQueries(store.t).insertService(db, service));
  });

  afterEach(async () => {
    for (const q of queues.splice(0)) await q.stop(50);
    await store.close();
  });

  /** One "engine": a queue and a scheduler sharing the test database and clock. */
  function engine() {
    const jobs = new JobQueue({ store, pollMs: 20, now: () => now });
    queues.push(jobs);
    const runner = {
      deploy: vi.fn(async (_s: ServiceRow, opts: { trigger: string }) => {
        deploys.push(opts.trigger);
        return { number: deploys.length };
      }),
    } as unknown as DeploymentRunner;
    const automation = new AutomationStore(store, runner, undefined, () => now);
    const scheduler = new Scheduler(automation, jobs);
    scheduler.registerJobs();
    const set = (schedule: Parameters<Scheduler["set"]>[2]) =>
      store.tx((db) => scheduler.set("ws", "svc", schedule, db));
    return { jobs, scheduler, set };
  }

  const row = () => store.run((db) => automationQueries(store.t).get(db, "ws", "svc"));
  const openJobs = async (jobs: JobQueue) => jobs.open("schedule:svc", SCHEDULE_JOB);

  it("queues the next run, and runs it when it's due", async () => {
    const { jobs, set } = engine();
    expect(iso(await set({ kind: "daily", time: "03:00" }))).toBe("2026-12-08T03:00:00.000Z");
    await jobs.start();
    const [job] = await openJobs(jobs);
    expect(iso(job?.runAfter)).toBe("2026-12-08T03:00:00.000Z");

    await new Promise((r) => setTimeout(r, 100));
    expect(deploys).toEqual([]); // not yet

    now = at("2026-12-08T03:00:01Z");
    await until(async () => deploys.length === 1);
    await until(async () => iso((await row())?.scheduleNextRunAt) === "2026-12-09T03:00:00.000Z");
    expect(deploys).toEqual(["schedule"]);
    expect(await row()).toMatchObject({ scheduleLastRunAt: now, scheduleLastResult: null });
    const next = await openJobs(jobs);
    expect(next.map((j) => iso(j.runAfter))).toEqual(["2026-12-09T03:00:00.000Z"]);
  });

  it("runs once after the engine was off for several runs, then counts from now", async () => {
    const first = engine();
    await first.set({ kind: "daily", time: "03:00" });
    await first.jobs.start();
    await first.jobs.stop(20); // the engine stops…

    now = at("2026-12-12T15:30:00Z"); // …and comes back five days later
    const second = engine();
    await second.jobs.start();
    await until(async () => deploys.length === 1);
    await until(async () => iso((await row())?.scheduleNextRunAt) === "2026-12-13T03:00:00.000Z");
    await new Promise((r) => setTimeout(r, 150));
    expect(deploys).toEqual(["schedule"]);
    expect((await row())?.scheduleLastRunAt).toBe(now);
  });

  it("replaces the queued run when the schedule changes, and clears it", async () => {
    const { jobs, scheduler, set } = engine();
    await jobs.start();
    await set({ kind: "daily", time: "03:00" });
    await scheduler.cancel("svc");
    expect(iso(await set({ kind: "weekly", day: 5, time: "22:00" }))).toBe(
      "2026-12-11T22:00:00.000Z",
    );
    expect((await openJobs(jobs)).map((j) => iso(j.runAfter))).toEqual([
      "2026-12-11T22:00:00.000Z",
    ]);
    await scheduler.cancel("svc");
    expect(await set(null)).toBeNull();
    expect(await openJobs(jobs)).toEqual([]);
    expect(await row()).toMatchObject({ schedule: null, scheduleNextRunAt: null });
  });

  it("ignores a run whose schedule was replaced without cancelling it", async () => {
    const { jobs, set } = engine();
    await set({ kind: "daily", time: "03:00" });
    // A stale job (e.g. left by a crash between cancel and set) for a time that's no longer next.
    await store.run((db) =>
      automationQueries(store.t).update(db, "ws", "svc", {
        scheduleNextRunAt: at("2026-12-10T03:00:00Z"),
      }),
    );
    now = at("2026-12-08T04:00:00Z");
    await jobs.start();
    await until(async () => (await openJobs(jobs)).length === 0);
    expect(deploys).toEqual([]);
  });

  it("doesn't start an app someone stopped", async () => {
    await store.run((db) =>
      projectQueries(store.t).insertDeployment(db, {
        id: "d1",
        workspaceId: "ws",
        serviceId: "svc",
        number: 1,
        trigger: "manual",
        sourceRevision: null,
        plan,
        state: "stopped",
        error: null,
        createdByUserId: null,
        createdAt: 0,
        startedAt: 0,
        finishedAt: 0,
      }),
    );
    const { jobs, set } = engine();
    await set({ kind: "daily", time: "03:00" });
    now = at("2026-12-08T03:00:00Z");
    await jobs.start();
    await until(async () => (await row())?.scheduleLastResult !== null);
    expect(deploys).toEqual([]);
    expect((await row())?.scheduleLastResult).toMatch(/stopped/);
  });

  it("queues a run again for a schedule that lost its job", async () => {
    const { jobs, scheduler, set } = engine();
    await set({ kind: "daily", time: "03:00" });
    await scheduler.cancel("svc");
    expect(await openJobs(jobs)).toEqual([]);
    await scheduler.reconcile("ws");
    expect((await openJobs(jobs)).map((j) => iso(j.runAfter))).toEqual([
      "2026-12-08T03:00:00.000Z",
    ]);
  });
});
