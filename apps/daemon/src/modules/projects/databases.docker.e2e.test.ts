import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

/** Against a real Docker engine (the Linux CI runner has one, so does Podman's `docker`). */
const hasDocker =
  process.platform === "linux" &&
  !process.env.SKIP_DOCKER &&
  spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { timeout: 15_000 })
    .status === 0;

const device = { name: "Laptop", platform: process.platform };

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

/** Send Redis commands and collect what it answers. */
function redis(port: number, commands: string): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let text = "";
    socket.on("data", (d) => {
      text += String(d);
      if (text.includes("PONG") || text.includes("-")) socket.end();
    });
    socket.on("connect", () => socket.write(commands));
    socket.on("close", () => resolve(text));
    socket.on("error", (e) => resolve(`error: ${e.message}`));
    setTimeout(() => socket.destroy(), 10_000).unref();
  });
}

describe.runIf(hasDocker)("databases in Docker (end to end)", { timeout: 300_000 }, () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);
  const serviceIds: string[] = [];

  beforeAll(async () => {
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
  }, 60_000);

  afterAll(async () => {
    await daemon.close();
    // Only what this test started: its containers and volumes, by service id.
    for (const id of serviceIds) {
      spawnSync("docker", ["rm", "--force", `selfhost-${id.toLowerCase()}`]);
      spawnSync("docker", ["volume", "rm", "--force", `selfhost-${id}-data`]);
    }
  }, 60_000);

  it("adds a Redis, connects an app to it, and removes it with its data", async () => {
    expect(
      await codeOf(as(owner).projects.createDatabase({ engine: "nope" as never, name: "x" })),
    ).toBe("BAD_REQUEST");
    const db = await as(owner).projects.createDatabase({ engine: "redis", name: "Cache" });
    const dbService = db.services[0]!;
    serviceIds.push(dbService.id);
    expect(dbService).toMatchObject({ kind: "database", driver: "docker" });
    // Its password is a secret setting.
    const dbEnv = await as(owner).services.env({ id: dbService.id });
    expect(dbEnv).toEqual([expect.objectContaining({ key: "REDIS_PASSWORD", secret: true })]);

    let state = "";
    for (let i = 0; i < 300 && !["running", "failed", "crashed"].includes(state); i++) {
      const [latest] = await as(owner).services.deployments({ id: dbService.id, limit: 1 });
      state = latest?.state ?? "";
      if (state !== "running") await new Promise((r) => setTimeout(r, 500));
    }
    if (state !== "running") {
      const [latest] = await as(owner).services.deployments({ id: dbService.id, limit: 1 });
      const logs = await as(owner).services.logs({ id: dbService.id, limit: 50 });
      console.log("DEPLOY", latest?.error, logs.lines.map((l) => l.text).join("\n"));
    }
    expect(state).toBe("running");

    const folder = fs.mkdtempSync(`${daemon.config.dataDir}/app-`);
    fs.writeFileSync(`${folder}/server.js`, "");
    const plan: Plan = {
      detector: "custom",
      confidence: 1,
      install: [],
      build: [],
      start: { command: "node", args: ["server.js"] },
      workdir: ".",
      ports: [],
      env: [],
      notes: [],
    };
    const app = await as(owner).projects.create({
      name: "Uses it",
      path: folder,
      plan,
      deploy: false,
    });
    const appId = app.services[0]!.id;
    expect(
      await codeOf(as(owner).projects.connectDatabase({ id: dbService.id, databaseId: appId })),
    ).toBe("BAD_REQUEST");
    const env = await as(owner).projects.connectDatabase({ id: appId, databaseId: dbService.id });
    const url = env.find((v) => v.key === "REDIS_URL");
    expect(url).toMatchObject({ secret: true });
    const parsed = new URL(url!.value!);
    expect(parsed.hostname).toBe("127.0.0.1");
    expect(Number(parsed.port)).toBe(dbService.port);

    // The app's address and password reach the real Redis.
    const answer = await redis(
      Number(parsed.port),
      `AUTH ${decodeURIComponent(parsed.password)}\r\nPING\r\n`,
    );
    expect(answer).toContain("+OK");
    expect(answer).toContain("+PONG");

    await as(owner).projects.delete({ id: db.id, deleteData: true });
    const volume = spawnSync("docker", ["volume", "inspect", `selfhost-${dbService.id}-data`]);
    expect(volume.status).not.toBe(0);
  });
});
