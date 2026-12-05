import type { Plan } from "@selfhost/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createStore, type Store } from "../core/store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";
import { projectQueries, type ProjectQueries, type ServiceRow } from "./projects.js";

const plan: Plan = {
  detector: "node",
  confidence: 0.9,
  install: [{ command: "npm", args: ["ci"] }],
  build: [],
  start: { command: "npm", args: ["start"] },
  workdir: ".",
  ports: [{ name: "web", protocol: "http" }],
  env: [],
  notes: [],
};

describe.each(TEST_DIALECTS)("project queries (%s)", (_name, open) => {
  let store: Store;
  let q: ProjectQueries;
  const ws = "ws-1";

  beforeEach(async () => {
    store = createStore(await open());
    q = projectQueries(store.t);
  });
  afterEach(() => store.close());

  const project = (id: string, workspaceId = ws) => ({
    id,
    workspaceId,
    name: `Project ${id}`,
    slug: id,
    description: null,
    color: null,
    icon: null,
    sortOrder: 0,
    categoryId: null as string | null,
    createdAt: 1,
    updatedAt: 1,
  });
  const service = (id: string, projectId: string, port: number | null): ServiceRow => ({
    id,
    workspaceId: ws,
    projectId,
    name: "web",
    kind: "web",
    driver: "native",
    source: { type: "localPath", path: "/srv/app" },
    plan,
    restartPolicy: "on-failure",
    autoStart: true,
    limits: null,
    port,
    createdAt: 1,
    updatedAt: 1,
  });

  it("stores projects and services with JSON and boolean columns intact", async () => {
    await store.run((db) => q.insertProject(db, project("p1")));
    await store.run((db) => q.insertProject(db, project("p2", "ws-2")));
    await store.run((db) => q.insertService(db, service("s1", "p1", 41000)));

    expect((await store.run((db) => q.listProjects(db, ws))).map((p) => p.id)).toEqual(["p1"]);
    expect(await store.run((db) => q.slugExists(db, ws, "p1"))).toBe(true);
    expect(await store.run((db) => q.slugExists(db, ws, "p2"))).toBe(false);
    expect(await store.run((db) => q.getService(db, ws, "s1"))).toEqual(service("s1", "p1", 41000));
    expect(await store.run((db) => q.getService(db, "ws-2", "s1"))).toBeUndefined();
    expect(await store.run((db) => q.allocatedPorts(db))).toEqual([41000]);
  });

  it("refuses to give the same host port to two services", async () => {
    await store.run((db) => q.insertProject(db, project("p1")));
    await store.run((db) => q.insertService(db, service("s1", "p1", 41000)));
    await expect(
      store.run((db) => q.insertService(db, service("s2", "p1", 41000))),
    ).rejects.toThrow();
    // Services without a port don't collide.
    await store.run((db) => q.insertService(db, service("s3", "p1", null)));
    await store.run((db) => q.insertService(db, service("s4", "p1", null)));
  });

  it("numbers deployments per service and finds them by state", async () => {
    await store.run((db) => q.insertProject(db, project("p1")));
    await store.run((db) => q.insertService(db, service("s1", "p1", null)));
    for (const id of ["d1", "d2"]) {
      const number = await store.run((db) => q.nextDeploymentNumber(db, ws, "s1"));
      await store.run((db) =>
        q.insertDeployment(db, {
          id,
          workspaceId: ws,
          serviceId: "s1",
          number,
          trigger: id === "d2" ? "git" : "manual",
          sourceRevision: id === "d2" ? { commit: "abc123", subject: "Fix the header" } : null,
          plan,
          state: "queued",
          error: null,
          createdByUserId: null,
          createdAt: number,
          startedAt: null,
          finishedAt: null,
        }),
      );
    }
    await store.run((db) => q.updateDeployment(db, ws, "d1", { state: "stopped", finishedAt: 5 }));
    const list = await store.run((db) => q.listDeployments(db, ws, "s1"));
    expect(list.map((d) => [d.id, d.number, d.state])).toEqual([
      ["d2", 2, "queued"],
      ["d1", 1, "stopped"],
    ]);
    expect(list[1]?.plan).toEqual(plan);
    expect(list[0]?.sourceRevision).toEqual({ commit: "abc123", subject: "Fix the header" });
    expect(list[1]?.sourceRevision).toBeNull();
    const live = await store.run((db) => q.deploymentsInState(db, ws, ["queued", "running"]));
    expect(live.map((d) => d.id)).toEqual(["d2"]);
  });

  it("replaces settings and deletes a project with everything in it", async () => {
    await store.run((db) => q.insertProject(db, project("p1")));
    await store.run((db) => q.insertService(db, service("s1", "p1", 41000)));
    const env = (key: string, secret = false) => ({
      id: `e-${key}`,
      workspaceId: ws,
      serviceId: "s1",
      key,
      value: "v",
      secret,
      updatedAt: 1,
    });
    await store.tx((db) => q.replaceEnv(db, ws, "s1", [env("B"), env("A", true)]));
    await store.tx((db) => q.replaceEnv(db, ws, "s1", [env("C"), env("A", true)]));
    expect(
      (await store.run((db) => q.listEnv(db, ws, "s1"))).map((e) => [e.key, e.secret]),
    ).toEqual([
      ["A", true],
      ["C", false],
    ]);

    await store.tx((db) => q.deleteProject(db, ws, "p1"));
    expect(await store.run((db) => q.listServices(db, ws))).toEqual([]);
    expect(await store.run((db) => q.listEnv(db, ws, "s1"))).toEqual([]);
    expect(await store.run((db) => q.allocatedPorts(db))).toEqual([]);
  });

  it("keeps sidebar groups in order, and ungroups their apps when one is deleted", async () => {
    const group = (id: string, sortOrder: number) => ({
      id,
      workspaceId: ws,
      name: `Group ${id}`,
      color: null,
      sortOrder,
      createdAt: 1,
    });
    expect(await store.run((db) => q.nextCategoryOrder(db, ws))).toBe(0);
    await store.run((db) => q.insertCategory(db, group("g2", 1)));
    await store.run((db) => q.insertCategory(db, group("g1", 0)));
    await store.run((db) => q.insertCategory(db, { ...group("other", 0), workspaceId: "ws2" }));
    expect(await store.run((db) => q.nextCategoryOrder(db, ws))).toBe(2);
    expect((await store.run((db) => q.listCategories(db, ws))).map((g) => g.id)).toEqual([
      "g1",
      "g2",
    ]);
    await store.run((db) => q.updateCategory(db, ws, "g1", { name: "Sites", color: "indigo" }));
    expect(await store.run((db) => q.getCategory(db, ws, "g1"))).toMatchObject({
      name: "Sites",
      color: "indigo",
    });
    expect(await store.run((db) => q.getCategory(db, "ws2", "g1"))).toBeUndefined();

    await store.run((db) => q.insertProject(db, { ...project("p1"), categoryId: "g1" }));
    await store.run((db) => q.insertProject(db, project("p2")));
    await store.run((db) => q.updateProject(db, ws, "p2", { categoryId: "g1" }));
    await store.tx((db) => q.deleteCategory(db, ws, "g1"));
    expect((await store.run((db) => q.listCategories(db, ws))).map((g) => g.id)).toEqual(["g2"]);
    expect((await store.run((db) => q.listProjects(db, ws))).map((p) => p.categoryId)).toEqual([
      null,
      null,
    ]);
  });

  it("keeps one tunnel per service and removes it with the project", async () => {
    await store.run((db) => q.insertProject(db, project("p1")));
    await store.run((db) => q.insertService(db, service("s1", "p1", 41000)));
    const tunnel = (id: string, kind: string) => ({
      id,
      workspaceId: ws,
      serviceId: "s1",
      kind,
      token: kind === "token" ? "sealed" : null,
      hostname: kind === "token" ? "app.example.com" : null,
      enabled: true,
      createdAt: 1,
      updatedAt: 1,
    });
    await store.tx((db) => q.saveTunnel(db, tunnel("t1", "quick")));
    await store.tx((db) => q.saveTunnel(db, tunnel("t2", "token")));
    expect(await store.run((db) => q.getTunnel(db, ws, "s1"))).toMatchObject({
      id: "t2",
      hostname: "app.example.com",
      enabled: true,
    });
    await store.run((db) => q.setTunnelEnabled(db, ws, "s1", false, 2));
    expect((await store.run((db) => q.listTunnels(db, ws)))[0]?.enabled).toBe(false);

    await store.run((db) => q.updateProject(db, ws, "p1", { color: "rose", icon: "rocket" }));
    expect(await store.run((db) => q.getProject(db, ws, "p1"))).toMatchObject({
      color: "rose",
      icon: "rocket",
    });

    await store.tx((db) => q.deleteProject(db, ws, "p1"));
    expect(await store.run((db) => q.getTunnel(db, ws, "s1"))).toBeUndefined();
  });
});
