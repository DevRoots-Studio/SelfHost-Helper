import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStore, type Store } from "../core/store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";
import { automationQueries, defaultAutomation, type AutomationQueries } from "./automation.js";
import { projectQueries } from "./projects.js";

describe.each(TEST_DIALECTS)("automation queries (%s)", (_name, open) => {
  let store: Store;
  let q: AutomationQueries;
  const ws = "ws-1";

  beforeEach(async () => {
    store = createStore(await open());
    q = automationQueries(store.t);
  });
  afterEach(() => store.close());

  it("creates a row on first change and updates it after", async () => {
    expect(await store.run((db) => q.get(db, ws, "s1"))).toBeUndefined();
    await store.run((db) =>
      q.upsert(db, defaultAutomation(ws, "s1", 1), { gitMode: "deploy", updatedAt: 2 }),
    );
    expect(await store.run((db) => q.get(db, ws, "s1"))).toMatchObject({
      gitMode: "deploy",
      gitBranch: null,
      gitIntervalMinutes: 5,
      schedule: null,
      updatedAt: 2,
    });
    await store.run((db) =>
      q.upsert(db, defaultAutomation(ws, "s1", 3), {
        schedule: { kind: "weekly", day: 1, time: "03:00" },
        scheduleNextRunAt: 99,
        updatedAt: 3,
      }),
    );
    await store.run((db) =>
      q.update(db, ws, "s1", {
        gitPending: { count: 2, latest: { commit: "abc", subject: "Fix it" } },
      }),
    );
    expect(await store.run((db) => q.get(db, ws, "s1"))).toMatchObject({
      gitMode: "deploy",
      schedule: { kind: "weekly", day: 1, time: "03:00" },
      scheduleNextRunAt: 99,
      gitPending: { count: 2, latest: { commit: "abc", subject: "Fix it" } },
    });
    expect(await store.run((db) => q.get(db, "other", "s1"))).toBeUndefined();
  });

  it("lists only services with something turned on", async () => {
    const row = (id: string) => defaultAutomation(ws, id, 1);
    await store.run(async (db) => {
      await q.upsert(db, row("git"), { gitMode: "notify" });
      await q.upsert(db, row("schedule"), { schedule: { kind: "daily", time: "04:00" } });
      await q.upsert(db, row("off"), {});
      await q.upsert(db, row("cleared"), { schedule: { kind: "daily", time: "04:00" } });
      await q.update(db, ws, "cleared", { schedule: null });
    });
    const active = await store.run((db) => q.listActive(db, ws));
    expect(active.map((r) => r.serviceId).sort()).toEqual(["git", "schedule"]);
  });

  it("goes away with its project", async () => {
    const p = projectQueries(store.t);
    await store.run(async (db) => {
      await p.insertProject(db, {
        id: "p1",
        workspaceId: ws,
        name: "P",
        slug: "p",
        description: null,
        color: null,
        icon: null,
        sortOrder: 0,
        categoryId: null,
        createdAt: 1,
        updatedAt: 1,
      });
      await p.insertService(db, {
        id: "s1",
        workspaceId: ws,
        projectId: "p1",
        name: "app",
        kind: "web",
        driver: "native",
        source: { type: "localPath", path: "/srv/app" },
        plan: null,
        restartPolicy: "never",
        autoStart: false,
        limits: null,
        port: null,
        createdAt: 1,
        updatedAt: 1,
      });
      await q.upsert(db, defaultAutomation(ws, "s1", 1), { gitMode: "deploy" });
    });
    await store.tx((db) => p.deleteProject(db, ws, "p1"));
    expect(await store.run((db) => q.get(db, ws, "s1"))).toBeUndefined();
  });
});
