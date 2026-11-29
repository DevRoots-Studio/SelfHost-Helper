import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Plan } from "@selfhost/domain";
import type { DriverContext, ResourceSample } from "@selfhost/plugin-sdk";
import { afterAll, describe, expect, it } from "vitest";
import { createDockerCli } from "./cli/docker-cli.js";
import { DockerDriver, imageName } from "./docker-driver.js";

/** Runs against a real Docker engine (the Linux CI runner has one); skipped elsewhere. */
const hasDocker =
  process.platform === "linux" &&
  spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { timeout: 15_000 })
    .status === 0;

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((r) => server.close(r));
  return port;
}

describe.runIf(hasDocker)("DockerDriver with a real Docker engine", () => {
  const serviceId = `it-${process.pid}-${Date.now()}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-docker-it-"));
  const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });

  afterAll(() => {
    docker("rm", "--force", `selfhost-${serviceId}`);
    docker("image", "rm", "--force", imageName(serviceId, "d1"));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("builds, runs with limits, serves, reports and stops an app", async () => {
    fs.writeFileSync(
      path.join(root, "server.js"),
      `require("http").createServer((q, s) => s.end("hello from " + process.env.GREETING))
        .listen(Number(process.env.PORT), () => console.log("listening on " + process.env.PORT));`,
    );
    const plan: Plan = {
      detector: "node",
      confidence: 1,
      runtime: { name: "node", version: "22", source: "managed" },
      install: [],
      build: [],
      start: { command: "node", args: ["server.js"] },
      workdir: "",
      ports: [{ name: "http", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const log: string[] = [];
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId,
      deploymentId: "d1",
      sourceRoot: root,
      env: { PORT: String(port), GREETING: "a container" },
      restartPolicy: "never",
      logDir: root,
      signal: controller.signal,
      log: (line) => log.push(line),
    };
    const driver = new DockerDriver({ cli: createDockerCli(), statsIntervalMs: 200 });

    const artifact = await driver.prepare(ctx, plan);
    const handle = await driver.start(ctx, artifact, { cpus: 0.5, memoryBytes: 128 * 1024 ** 2 });

    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("hello from a container");
    expect(await driver.status(ctx, handle)).toBe("running");

    // The limits are the container's own (ADR-0030).
    const limits = docker(
      "inspect",
      "--format",
      "{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}",
      handle.ref,
    );
    expect(limits.stdout.trim()).toBe(`${128 * 1024 ** 2} 500000000`);

    const samples: ResourceSample[] = [];
    for await (const sample of driver.stats(ctx, handle)) {
      samples.push(sample);
      break;
    }
    expect(samples[0]!.memoryBytes).toBeGreaterThan(0);

    const logs = [];
    for await (const chunk of driver.logs(ctx, handle)) logs.push(chunk.text);
    expect(logs).toContain(`listening on ${port}`);
    expect(await driver.reconcile(ctx)).toContainEqual(handle);
    const all = await driver.sampleAll(ctx);
    expect(all.get(ctx.serviceId)).toMatchObject({ status: "running", restarts: 0 });
    expect(all.get(ctx.serviceId)!.memoryBytes).toBeGreaterThan(0);
    expect(all.get(ctx.serviceId)!.startedAt).toBeGreaterThan(Date.now() - 300_000);
    expect((await driver.statuses(ctx)).get(ctx.serviceId)).toBe("running");

    await driver.stop(ctx, handle, { graceMs: 2000 });
    expect(["stopped", "crashed"]).toContain(await driver.status(ctx, handle));
    controller.abort();
  }, 300_000);
});
