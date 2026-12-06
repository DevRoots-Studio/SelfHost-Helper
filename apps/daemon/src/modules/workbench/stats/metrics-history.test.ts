import { createStore, metricsQueries, openDatabase, type Store } from "@selfhost/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AppContext } from "../app-context.js";
import { KEEP, MetricsHistory } from "./metrics-history.js";
import { StatsService } from "./stats.service.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 6, 10, 0, 0); // on the hour

describe("MetricsHistory", () => {
  let store: Store;
  let now = T0;
  let history: MetricsHistory;
  beforeEach(async () => {
    store = createStore(await openDatabase({ dialect: "sqlite", file: ":memory:" }));
    now = T0;
    history = new MetricsHistory(store, () => now);
  });
  afterEach(() => store.close());

  it("sums samples into minutes, written when the minute ends, and shows the one under way", async () => {
    history.add("s1", "ws", { t: T0 + 1_000, cpu: 10, memory: 100 });
    history.add("s1", "ws", { t: T0 + 20_000, cpu: 30, memory: 300 });
    // The minute under way is in the history before it's written.
    let read = await history.read("ws", "s1", "1h");
    expect(read).toMatchObject({ resolution: "minute" });
    expect(read.points).toEqual([{ t: T0, cpu: 20, cpuMax: 30, memory: 200, memoryMax: 300 }]);
    now = T0 + MIN + 5_000;
    history.add("s1", "ws", { t: now, cpu: 50, memory: 500 });
    await history.tick();
    read = await history.read("ws", "s1", "1h");
    expect(read.points.map((p) => [p.t, p.cpu])).toEqual([
      [T0, 20],
      [T0 + MIN, 50],
    ]);
  });

  it("rolls finished hours up, idempotently, and counts the hour under way in 7 days", async () => {
    // Two minutes in the 10:00 hour, one in 11:00.
    for (const [t, cpu] of [
      [T0, 10],
      [T0 + 30 * MIN, 30],
    ] as const)
      history.add("s1", "ws", { t, cpu, memory: 1000 });
    now = T0 + HOUR + MIN;
    history.add("s1", "ws", { t: T0 + HOUR, cpu: 90, memory: 2000 });
    await history.flush();
    await history.rollup(T0 + HOUR);
    await history.rollup(T0 + HOUR); // again: replaced, not added twice
    const hours = await store.run((db) => metricsQueries(store.t).list(db, "ws", "s1", "hour", 0));
    expect(hours).toEqual([
      expect.objectContaining({ at: T0, cpuAvg: 200, cpuMax: 300, samples: 2 }),
    ]);
    const week = await history.read("ws", "s1", "7d");
    expect(week.resolution).toBe("hour");
    expect(week.points.map((p) => [p.t, p.cpu])).toEqual([
      [T0, 20],
      [T0 + HOUR, 90],
    ]);
  });

  it("drops rows past their retention, and a removed app's history", async () => {
    const q = metricsQueries(store.t);
    const row = (resolution: "minute" | "hour", at: number) => ({
      serviceId: "s1",
      workspaceId: "ws",
      resolution,
      at,
      cpuAvg: 1,
      cpuMax: 1,
      memoryAvg: 1,
      memoryMax: 1,
      samples: 1,
    });
    now = T0 + 100 * 24 * HOUR;
    await store.run((db) =>
      q.add(db, [
        row("minute", now - KEEP.minute - HOUR),
        row("minute", now - HOUR),
        row("hour", now - KEEP.hour - HOUR),
        row("hour", now - 2 * HOUR),
      ]),
    );
    await history.rollup(Math.floor(now / HOUR) * HOUR);
    expect(await store.run((db) => q.between(db, "minute", 0, now))).toHaveLength(1);
    expect((await store.run((db) => q.between(db, "hour", 0, now))).length).toBeGreaterThanOrEqual(
      1,
    );
    expect(await store.run((db) => q.between(db, "hour", 0, now - KEEP.hour))).toHaveLength(0);
    await history.forget(["s1"]);
    expect(await store.run((db) => q.between(db, "minute", 0, now))).toHaveLength(0);
  });
});

describe("StatsService recording", () => {
  it("records a running app's samples with nobody watching, and leaves a gap while it's stopped", async () => {
    const store = createStore(await openDatabase({ dialect: "sqlite", file: ":memory:" }));
    let now = T0;
    let running = true;
    const history = new MetricsHistory(store, () => now);
    const stats = new StatsService({
      ctx: {
        service: async () => ({ driver: "native", workspaceId: "ws" }),
      } as unknown as AppContext,
      processStates: async () =>
        new Map([
          [
            "svc",
            running
              ? { id: "svc", pid: 5, state: "running", restarts: 0, startedAt: 1, exitCode: null }
              : {
                  id: "svc",
                  pid: null,
                  state: "exited",
                  restarts: 0,
                  startedAt: null,
                  exitCode: 0,
                },
          ],
        ]) as never,
      readTable: async () => new Map([[5, { ppid: 1, memory: 4096, cpuMs: 0 }]]),
      now: () => now,
      history,
      running: async () => (running ? [{ id: "svc", workspaceId: "ws", driver: "native" }] : []),
      recordMs: 60_000,
    });
    await stats.sample();
    now += 10_000;
    await stats.sample();
    running = false;
    now += MIN; // the running list is refreshed each minute
    await stats.sample();
    await history.tick();
    const read = await stats.history({} as never, "svc", "1h");
    expect(read.points).toHaveLength(1);
    expect(read.points[0]).toMatchObject({ t: T0, memory: 4096 });
    await stats.shutdown();
    store.close();
  });
});
