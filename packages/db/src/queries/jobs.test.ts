import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStore, type Store } from "../core/store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";
import { jobQueries, type JobQueries, type JobRow } from "./jobs.js";

describe.each(TEST_DIALECTS)("job queries (%s)", (_name, open) => {
  let store: Store;
  let q: JobQueries;

  beforeEach(async () => {
    store = createStore(await open());
    q = jobQueries(store.t);
  });
  afterEach(() => store.close());

  const job = (id: string, patch: Partial<JobRow> = {}): JobRow => ({
    id,
    workspaceId: "ws",
    type: "test",
    key: null,
    payload: { n: id },
    state: "queued",
    attempts: 0,
    maxAttempts: 1,
    progress: null,
    error: null,
    runAfter: 0,
    leaseUntil: null,
    createdAt: 0,
    startedAt: null,
    finishedAt: null,
    ...patch,
  });

  it("stores and updates jobs with their JSON payload", async () => {
    await store.run((db) => q.insertJob(db, job("a")));
    await store.run((db) =>
      q.updateJob(db, "a", { state: "running", attempts: 1, progress: { step: "build" } }),
    );
    expect(await store.run((db) => q.getJob(db, "a"))).toMatchObject({
      payload: { n: "a" },
      state: "running",
      attempts: 1,
      progress: { step: "build" },
    });
  });

  it("lists due jobs oldest first and finds the next wake-up", async () => {
    await store.run(async (db) => {
      await q.insertJob(db, job("later", { runAfter: 500 }));
      await q.insertJob(db, job("b", { runAfter: 10, createdAt: 2 }));
      await q.insertJob(db, job("a", { runAfter: 10, createdAt: 1 }));
      await q.insertJob(db, job("done", { state: "succeeded" }));
    });
    expect((await store.run((db) => q.dueJobs(db, 100, 10))).map((j) => j.id)).toEqual(["a", "b"]);
    expect(await store.run((db) => q.nextRunAfter(db))).toBe(10);
  });

  it("finds open jobs by key and prunes old finished ones", async () => {
    await store.run(async (db) => {
      await q.insertJob(db, job("open", { key: "svc", type: "deploy" }));
      await q.insertJob(db, job("other", { key: "svc", type: "backup" }));
      await q.insertJob(db, job("old", { key: "svc", state: "failed", finishedAt: 5 }));
      await q.insertJob(db, job("new", { state: "succeeded", finishedAt: 50 }));
    });
    expect((await store.run((db) => q.openJobsForKey(db, "svc"))).map((j) => j.id)).toEqual([
      "open",
      "other",
    ]);
    expect(
      (await store.run((db) => q.openJobsForKey(db, "svc", "deploy"))).map((j) => j.id),
    ).toEqual(["open"]);
    await store.run((db) => q.pruneFinished(db, 10));
    expect(await store.run((db) => q.getJob(db, "old"))).toBeUndefined();
    expect(await store.run((db) => q.getJob(db, "new"))).toBeDefined();
  });
});
