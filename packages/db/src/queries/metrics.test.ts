import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStore, type Store } from "../core/store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";
import { metricsQueries, type MetricsQueries, type MetricsRow } from "./metrics.js";

const row = (patch: Partial<MetricsRow>): MetricsRow => ({
  serviceId: "s1",
  workspaceId: "ws",
  resolution: "minute",
  at: 60_000,
  cpuAvg: 100,
  cpuMax: 200,
  memoryAvg: 5_000_000_000, // over 2^32: memory is a 64-bit integer in both databases
  memoryMax: 6_000_000_000,
  samples: 10,
  ...patch,
});

describe.each(TEST_DIALECTS)("metrics queries (%s)", (_name, open) => {
  let store: Store;
  let q: MetricsQueries;
  beforeEach(async () => {
    store = createStore(await open());
    q = metricsQueries(store.t);
  });
  afterEach(() => store.close());

  it("stores rollups and lists them oldest first", async () => {
    await store.run((db) =>
      q.add(db, [row({ at: 120_000 }), row({ at: 60_000 }), row({ resolution: "hour", at: 0 })]),
    );
    const minutes = await store.run((db) => q.list(db, "ws", "s1", "minute", 0));
    expect(minutes.map((r) => r.at)).toEqual([60_000, 120_000]);
    expect(minutes[0]).toMatchObject({ memoryAvg: 5_000_000_000, memoryMax: 6_000_000_000 });
    expect(await store.run((db) => q.list(db, "ws", "s1", "minute", 100_000))).toHaveLength(1);
    expect(await store.run((db) => q.list(db, "other", "s1", "minute", 0))).toHaveLength(0);
  });

  it("merges a second write to the same period, weighted by samples", async () => {
    await store.run((db) => q.add(db, [row({ cpuAvg: 100, cpuMax: 200, samples: 10 })]));
    await store.run((db) =>
      q.add(db, [
        row({
          cpuAvg: 400,
          cpuMax: 500,
          memoryAvg: 2_000_000_000,
          memoryMax: 3_000_000_000,
          samples: 30,
        }),
      ]),
    );
    const [merged] = await store.run((db) => q.list(db, "ws", "s1", "minute", 0));
    expect(merged).toMatchObject({
      cpuAvg: 325, // (100*10 + 400*30) / 40
      cpuMax: 500,
      memoryAvg: 2_750_000_000,
      memoryMax: 6_000_000_000,
      samples: 40,
    });
  });

  it("replaces a period with put", async () => {
    await store.run((db) => q.add(db, [row({ resolution: "hour", at: 0, samples: 60 })]));
    await store.run((db) =>
      q.put(db, [row({ resolution: "hour", at: 0, cpuAvg: 7, samples: 30 })]),
    );
    const [hour] = await store.run((db) => q.list(db, "ws", "s1", "hour", 0));
    expect(hour).toMatchObject({ cpuAvg: 7, samples: 30 });
  });

  it("reads a period for rollups, sweeps old rows and forgets a service", async () => {
    await store.run((db) =>
      q.add(db, [
        row({ at: 0 }),
        row({ at: 60_000 }),
        row({ serviceId: "s2", at: 60_000 }),
        row({ resolution: "hour", at: 0 }),
      ]),
    );
    expect(await store.run((db) => q.between(db, "minute", 0, 120_000))).toHaveLength(3);
    await store.run((db) => q.sweep(db, "minute", 60_000));
    expect((await store.run((db) => q.between(db, "minute", 0, 1e12))).map((r) => r.at)).toEqual([
      60_000, 60_000,
    ]);
    await store.run((db) => q.forget(db, ["s1"]));
    expect(await store.run((db) => q.list(db, "ws", "s1", "hour", 0))).toHaveLength(0);
    expect(await store.run((db) => q.list(db, "ws", "s2", "minute", 0))).toHaveLength(1);
  });
});
