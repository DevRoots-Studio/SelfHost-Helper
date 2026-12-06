import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { schemaVersion } from "../core/connection.js";
import { createStore, type Store } from "../core/store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";
import { BACKUP_TABLES, backupQueries } from "./backup.js";
import { automationQueries, defaultAutomation } from "./automation.js";

describe.each(TEST_DIALECTS)("backup queries (%s)", (_name, open) => {
  let store: Store;
  beforeEach(async () => {
    store = createStore(await open());
  });
  afterEach(() => store.close());

  it("reads every table as plain values, and puts them back whole", async () => {
    await store.run((db) =>
      db.insert(store.t.workspaces).values({
        id: "ws",
        name: "Home",
        ownerUserId: null,
        setupCodeHash: null,
        settings: { a: 1 },
        createdAt: 1,
      }),
    );
    await store.run((db) =>
      automationQueries(store.t).upsert(db, defaultAutomation("ws", "s1", 5), {
        schedule: { kind: "daily", time: "03:00" },
      }),
    );
    const q = backupQueries(store.t);
    const saved = await store.run((db) => q.read(db));
    expect(Object.keys(saved)).toEqual([...BACKUP_TABLES]);
    expect(saved.workspaces).toEqual([
      expect.objectContaining({ id: "ws", name: "Home", settings: { a: 1 } }),
    ]);
    expect(saved.serviceAutomation[0]).toMatchObject({
      schedule: { kind: "daily", time: "03:00" },
    });

    // Changed after the backup…
    await store.run((db) =>
      automationQueries(store.t).upsert(db, defaultAutomation("ws", "s2", 6), {
        gitMode: "deploy",
      }),
    );
    // …and restored: exactly the backed-up rows again, through a JSON round trip.
    const viaFile = JSON.parse(JSON.stringify(saved)) as typeof saved;
    await store.tx((db) => q.replace(db, viaFile));
    expect(await store.run((db) => q.read(db))).toEqual(saved);
  });

  it("knows the schema's version", () => {
    expect(schemaVersion()).toBeGreaterThanOrEqual(8);
  });
});
