import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DomainEventOf, Plan } from "@selfhost/contracts";
import {
  createStore,
  openDatabase,
  projectQueries,
  type DeploymentRow,
  type ServiceRow,
  type Store,
} from "@selfhost/db";
import type { Driver } from "@selfhost/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventBus } from "../../../core/events/event-bus.js";
import { JobQueue } from "../../../core/jobs/job-queue.js";
import { SecretBox } from "../../../core/secrets/secret-box.js";
import { DeploymentRunner } from "./deployment-runner.js";

const plan: Plan = {
  detector: "node",
  confidence: 1,
  install: [],
  build: [],
  start: { command: "node", args: ["worker.js"] },
  workdir: ".",
  ports: [],
  env: [],
  notes: [],
};

/** A driver whose build waits for `release()`, honouring cancellation. */
function fakeDriver() {
  let release!: () => void;
  let gate = new Promise<void>((r) => (release = r));
  let running = false;
  const driver = {
    id: "native",
    supportsLimits: false,
    prepares: 0,
    async prepare(ctx) {
      driver.prepares++;
      await new Promise<void>((resolve, reject) => {
        void gate.then(resolve);
        ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason as Error));
      });
      return { kind: "native" } as never;
    },
    async start() {
      running = true;
      return { driver: "native", ref: "svc" };
    },
    async stop() {
      running = false;
    },
    async status() {
      return running ? "running" : "stopped";
    },
    handle(serviceId: string) {
      return { driver: "native" as const, ref: serviceId };
    },
  } as Partial<Driver> & { prepares: number };
  return {
    driver: driver as unknown as Driver & { prepares: number },
    release: () => release(),
    block: () => (gate = new Promise<void>((r) => (release = r))),
  };
}

async function until(check: () => Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 15));
  }
}

describe("DeploymentRunner on the job queue", () => {
  let store: Store;
  let dir: string;
  let service: ServiceRow;
  const queues: JobQueue[] = [];

  beforeEach(async () => {
    store = createStore(await openDatabase({ dialect: "sqlite", file: ":memory:" }));
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-runner-"));
    const q = projectQueries(store.t);
    service = {
      id: "svc",
      workspaceId: "ws",
      projectId: "proj",
      name: "worker",
      kind: "worker",
      driver: "native",
      source: { type: "localPath", path: dir },
      plan,
      restartPolicy: "never",
      limits: null,
      autoStart: false,
      port: null,
      createdAt: 0,
      updatedAt: 0,
    };
    await store.run(async (db) => {
      await q.insertProject(db, {
        id: "proj",
        workspaceId: "ws",
        name: "Worker",
        slug: "worker",
        description: null,
        color: null,
        icon: null,
        sortOrder: 0,
        categoryId: null,
        createdAt: 0,
        updatedAt: 0,
      });
      await q.insertService(db, service);
    });
  });

  afterEach(async () => {
    for (const q of queues.splice(0)) await q.stop(50);
    await store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** One "daemon": a queue and a runner sharing the test database. */
  function daemon(
    driver: Driver,
    events?: EventBus,
    extra: {
      drivers?: Partial<Record<string, Driver>>;
      driverProblem?: () => Promise<string | undefined>;
    } = {},
  ) {
    const jobs = new JobQueue({ store, pollMs: 20, ...(events && { events }) });
    queues.push(jobs);
    const runner = new DeploymentRunner({
      store,
      drivers: { native: driver, ...extra.drivers },
      ...(extra.driverProblem && { driverProblem: extra.driverProblem }),
      jobs,
      ...(events && { events }),
      secrets: new SecretBox(crypto.randomBytes(32)),
      logsDir: path.join(dir, ".logs"),
      processStates: async () => new Map(),
      startTimeoutMs: 2000,
      // Workers count as running once they stay up this long; the default 3 s only slows tests.
      settleMs: 200,
    });
    runner.registerJobs();
    return { jobs, runner };
  }

  const deployment = (id: string) =>
    store.run((db) =>
      projectQueries(store.t).getDeployment(db, "ws", id),
    ) as Promise<DeploymentRow>;

  it("resumes a deployment interrupted by a restart", async () => {
    const fake = fakeDriver();
    const first = daemon(fake.driver);
    await first.jobs.start();
    const d = await first.runner.deploy(service, { trigger: "manual", userId: null });
    await until(async () => (await deployment(d.id)).state === "building");

    await first.jobs.stop(20); // the engine stops mid-build
    expect((await deployment(d.id)).state).toBe("building");

    const second = daemon(fake.driver);
    await second.runner.reconcile("ws");
    await second.jobs.start();
    fake.release();
    await until(async () => (await deployment(d.id)).state === "running");
    expect(fake.driver.prepares).toBe(2);
    const log = fs.readFileSync(
      path.join(dir, ".logs", "svc", fs.readdirSync(path.join(dir, ".logs", "svc"))[0]!),
      "utf8",
    );
    expect(log).toContain("starts over");
  });

  it("starts crashed apps set to start with the computer, not stopped ones", async () => {
    const q = projectQueries(store.t);
    const past = (state: string, serviceId: string, number: number): DeploymentRow => ({
      id: `old-${serviceId}`,
      workspaceId: "ws",
      serviceId,
      number,
      trigger: "manual",
      sourceRevision: null,
      plan,
      state,
      error: null,
      createdByUserId: null,
      createdAt: 0,
      startedAt: 0,
      finishedAt: 0,
    });
    await store.run(async (db) => {
      await q.updateService(db, "ws", "svc", { autoStart: true });
      await q.insertService(db, { ...service, id: "stopped", autoStart: true });
      await q.insertDeployment(db, past("crashed", "svc", 1));
      await q.insertDeployment(db, past("stopped", "stopped", 1));
    });
    const fake = fakeDriver();
    fake.release();
    const { jobs, runner } = daemon(fake.driver);
    await jobs.start();
    await runner.reconcile("ws");
    await runner.settled("svc");
    const latest = (id: string) =>
      store.run((db) => q.listDeployments(db, "ws", id, 1)).then(([d]) => d!);
    expect(await latest("svc")).toMatchObject({
      number: 2,
      trigger: "autostart",
      state: "running",
    });
    expect(await latest("stopped")).toMatchObject({ number: 1, state: "stopped" });
  });

  it("supersedes a deployment in progress and publishes state changes", async () => {
    const events = new EventBus();
    const states: string[] = [];
    events.on(
      "deployment.state_changed",
      (e: DomainEventOf<"deployment.state_changed">) => void states.push(`#${e.number}:${e.state}`),
    );
    const fake = fakeDriver();
    const { jobs, runner } = daemon(fake.driver, events);
    await jobs.start();
    const one = await runner.deploy(service, { trigger: "manual", userId: null });
    await until(async () => (await deployment(one.id)).state === "building");
    const two = await runner.deploy(service, { trigger: "manual", userId: null });
    fake.release();
    await runner.settled(service.id);
    expect((await deployment(one.id)).state).toBe("superseded");
    expect((await deployment(two.id)).state).toBe("running");
    await events.idle();
    expect(states).toEqual(
      expect.arrayContaining(["#1:queued", "#1:building", "#1:superseded", "#2:running"]),
    );
    expect(await runner.statuses("ws")).toEqual(new Map());
  });
  /** A container driver that records its limits and streams two lines of output. */
  function fakeDocker() {
    let running = false;
    const started: unknown[] = [];
    const driver = {
      id: "docker",
      supportsLimits: true,
      async prepare() {
        return { driver: "docker", ref: "img" };
      },
      async start(_ctx: unknown, _artifact: unknown, limits: unknown) {
        started.push(limits);
        running = true;
        return { driver: "docker" as const, ref: "selfhost-svc" };
      },
      async stop() {
        running = false;
      },
      async status() {
        return running ? "running" : "stopped";
      },
      handle: () => ({ driver: "docker" as const, ref: "selfhost-svc" }),
      async statuses() {
        // A leftover container of another service that runs natively must not count.
        return new Map([
          ["svc", running ? "running" : "stopped"],
          ["other", "running"],
        ]);
      },
      async *followLogs() {
        yield { ts: 1, stream: "stdout" as const, text: "hello from the container" };
        yield { ts: 2, stream: "stderr" as const, text: "a warning" };
      },
    };
    return { driver: driver as unknown as Driver, started };
  }

  async function useDocker(limits: ServiceRow["limits"]) {
    await store.run((db) =>
      projectQueries(store.t).updateService(db, "ws", "svc", { driver: "docker", limits }),
    );
    return { ...service, driver: "docker", limits };
  }

  const logText = () => {
    const logs = path.join(dir, ".logs", "svc");
    return fs
      .readdirSync(logs)
      .map((f) => fs.readFileSync(path.join(logs, f), "utf8"))
      .join("");
  };

  it("runs a Docker app with its limits, copies its output and reports its status", async () => {
    const docker = fakeDocker();
    const { jobs, runner } = daemon(fakeDriver().driver, undefined, {
      drivers: { docker: docker.driver },
    });
    await jobs.start();
    const svc = await useDocker({ cpus: 0.5, memoryMb: 128 });
    const d = await runner.deploy(svc, { trigger: "manual", userId: null });
    await until(async () => (await deployment(d.id)).state === "running");
    expect(docker.started).toEqual([{ cpus: 0.5, memoryBytes: 128 * 1024 * 1024 }]);
    await until(async () => logText().includes("a warning"));
    expect(logText()).toContain("hello from the container");
    expect(logText()).toContain("Runs in Docker");
    expect(await runner.statuses("ws")).toEqual(new Map([["svc", "running"]]));

    await runner.stop(svc);
    expect(await runner.statuses("ws")).toEqual(new Map([["svc", "stopped"]]));
  });

  it("fails a deployment in plain words when Docker can't be used", async () => {
    const docker = fakeDocker();
    const { jobs, runner } = daemon(fakeDriver().driver, undefined, {
      drivers: { docker: docker.driver },
      driverProblem: async () => "Docker isn't running. Start Docker, then deploy again.",
    });
    await jobs.start();
    const svc = await useDocker(null);
    const d = await runner.deploy(svc, { trigger: "manual", userId: null });
    await until(async () => (await deployment(d.id)).state === "failed");
    expect((await deployment(d.id)).error).toBe(
      "Docker isn't running. Start Docker, then deploy again.",
    );
    expect(docker.started).toEqual([]);
  });
});
