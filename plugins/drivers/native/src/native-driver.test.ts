import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { Plan } from "@selfhost/domain";
import type { DriverContext, RuntimeProvider } from "@selfhost/plugin-sdk";
import { tailLogs } from "@selfhost/supervisor-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { definedEnv } from "./env/process-env.js";
import { NativeDriver } from "./native-driver.js";
import { StepError } from "./steps/run-step.js";
import { connectOrStartSupervisor, type SupervisorClient } from "./supervisor/supervisor-client.js";

// A real selfhost-supervisor (the built app), started the way the daemon starts it.
const require = createRequire(import.meta.url);
const supervisorMain = path.join(
  path.dirname(require.resolve("@selfhost/supervisor/package.json")),
  "dist",
  "main.js",
);
const unique = `selfhost-driver-test-${process.pid}`;
const pipePath =
  process.platform === "win32"
    ? `\\\\.\\pipe\\${unique}`
    : path.join(os.tmpdir(), `${unique}.sock`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-driver-"));

/** The daemon's own Node stands in for a managed runtime. */
const runtimes: RuntimeProvider = {
  ensure: () =>
    Promise.resolve({
      name: "node",
      version: process.versions.node,
      source: "system",
      pathDirs: [path.dirname(process.execPath)],
      resolve: (step) =>
        Promise.resolve({
          command: step.command === "node" ? process.execPath : step.command,
          args: [...step.args],
        }),
    }),
};

let supervisor: SupervisorClient;
let driver: NativeDriver;

beforeAll(async () => {
  supervisor = await connectOrStartSupervisor({
    pipePath,
    command: process.execPath,
    args: [supervisorMain],
  });
  driver = new NativeDriver({
    supervisor: () => Promise.resolve(supervisor),
    runtimes,
    baseEnv: definedEnv(process.env),
  });
});

afterAll(async () => {
  const pid = supervisor.supervisorPid;
  supervisor.close();
  if (pid) process.kill(pid); // only the supervisor this test started
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(tmp, { recursive: true, force: true });
});

let n = 0;
function context(sourceRoot: string, env: Record<string, string> = {}): DriverContext {
  const serviceId = `svc-${++n}`;
  return {
    workspaceId: "ws",
    serviceId,
    deploymentId: `dep-${n}`,
    sourceRoot,
    env,
    restartPolicy: "on-failure",
    logDir: path.join(tmp, "logs", serviceId),
    signal: new AbortController().signal,
    log: () => {},
  };
}

const basePlan: Plan = {
  detector: "test",
  confidence: 1,
  runtime: { name: "node", version: "24", source: "managed" },
  install: [],
  build: [],
  workdir: ".",
  ports: [{ name: "web", protocol: "http" }],
  env: [],
  notes: [],
};

async function waitForHttp(url: string): Promise<string> {
  for (let i = 0; i < 100; i++) {
    try {
      return await (await fetch(url)).text();
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`Nothing answered at ${url}`);
}

const freePort = () => 43000 + (process.pid % 1000) + ++n;

// Real processes under a real supervisor: a busy CI runner can take more than vitest's 5 s default.
describe("native driver", { timeout: 30_000 }, () => {
  it("connects to the supervisor it started", () => {
    expect(supervisor.supervisorVersion).toMatch(/\d/);
    expect(supervisor.supervisorPid).toBeGreaterThan(0);
    expect(supervisor.supervisorPid).not.toBe(process.pid);
  });

  it("installs, builds and runs an app under the supervisor, with logs", async () => {
    const source = path.join(tmp, "app");
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(
      path.join(source, "server.js"),
      `require("http").createServer((q,s)=>s.end("hello "+process.env.GREETING+" "+process.env.NODE_ENV)).listen(process.env.PORT,()=>console.log("listening"));`,
    );
    const port = freePort();
    const ctx = context(source, { PORT: String(port), GREETING: "world" });
    const lines: string[] = [];
    ctx.log = (line) => lines.push(line);

    const artifact = await driver.prepare(ctx, {
      ...basePlan,
      install: [{ command: "node", args: ["-e", "console.log('installed')"] }],
      build: [{ command: "node", args: ["-e", "require('fs').writeFileSync('built.txt','ok')"] }],
      start: { command: "node", args: ["server.js"] },
    });
    expect(lines).toContain("installed");
    expect(fs.readFileSync(path.join(source, "built.txt"), "utf8")).toBe("ok");

    const handle = await driver.start(ctx, artifact);
    expect(await waitForHttp(`http://127.0.0.1:${port}/`)).toBe("hello world production");
    expect(await driver.status(ctx, handle)).toBe("running");
    expect((await driver.reconcile()).map((h) => h.ref)).toContain(ctx.serviceId);

    await driver.stop(ctx, handle, { graceMs: 2000 });
    expect(await driver.status(ctx, handle)).toBe("stopped");
    const logged = tailLogs(ctx.logDir, 100).lines;
    expect(logged.some((l) => l.stream === "stdout" && l.text === "listening")).toBe(true);
    expect(logged.every((l) => l.deploymentId === ctx.deploymentId)).toBe(true);
  });

  it("fills ${HOST} and ${PORT} into the start command, and runs with the runtime's settings", async () => {
    const source = path.join(tmp, "args-app");
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(
      path.join(source, "server.js"),
      `const [host, port] = process.argv.slice(2); require("http").createServer((q,s)=>s.end(host+" "+process.env.FROM_RUNTIME+" "+process.env.SHARED)).listen(Number(port), host);`,
    );
    let asked: string | undefined;
    const withEnv = new NativeDriver({
      supervisor: () => Promise.resolve(supervisor),
      runtimes: {
        ensure: async (runtime, opts) => {
          asked = opts.workdir;
          return {
            ...(await runtimes.ensure(runtime, opts)),
            env: { FROM_RUNTIME: "venv", SHARED: "runtime" },
          };
        },
      },
      baseEnv: definedEnv(process.env),
    });
    const port = freePort();
    // The app's own settings win over the runtime's.
    const ctx = context(source, { PORT: String(port), SHARED: "app" });
    const artifact = await withEnv.prepare(ctx, {
      ...basePlan,
      start: { command: "node", args: ["server.js", "${HOST}", "${PORT}"] },
    });
    expect(asked).toBe(source);
    const handle = await withEnv.start(ctx, artifact);
    expect(await waitForHttp(`http://127.0.0.1:${port}/`)).toBe("127.0.0.1 venv app");
    await withEnv.stop(ctx, handle, { graceMs: 2000 });

    // No port to give it: say so instead of starting the app on "${PORT}".
    await expect(withEnv.start(context(source), artifact)).rejects.toThrow(/no port/);
  });

  it("serves static output without exposing dotfiles", async () => {
    const source = path.join(tmp, "site");
    fs.mkdirSync(path.join(source, "dist"), { recursive: true });
    fs.writeFileSync(path.join(source, "dist", "index.html"), "<h1>static</h1>");
    fs.writeFileSync(path.join(source, ".env"), "SECRET=1");
    const port = freePort();
    const ctx = context(source, { PORT: String(port) });
    const artifact = await driver.prepare(ctx, {
      ...basePlan,
      staticOutput: "dist",
      ports: [],
    });
    const handle = await driver.start(ctx, artifact);
    expect(await waitForHttp(`http://127.0.0.1:${port}/`)).toBe("<h1>static</h1>");
    await driver.stop(ctx, handle, { graceMs: 1000 });
  });

  it("fails a deployment whose build step fails, with the step's output logged", async () => {
    const source = path.join(tmp, "broken");
    fs.mkdirSync(source, { recursive: true });
    const ctx = context(source);
    const lines: string[] = [];
    ctx.log = (line) => lines.push(line);
    await expect(
      driver.prepare(ctx, {
        ...basePlan,
        build: [{ command: "node", args: ["-e", "console.error('boom'); process.exit(4)"] }],
        start: { command: "node", args: ["x.js"] },
      }),
    ).rejects.toMatchObject({ name: "StepError", exitCode: 4 });
    expect(lines).toContain("boom");
  });

  it("refuses plan paths outside the project", async () => {
    const ctx = context(path.join(tmp, "app"));
    await expect(
      driver.prepare(ctx, { ...basePlan, workdir: "..", start: { command: "node", args: [] } }),
    ).rejects.toThrow(/outside the project/);
  });

  it("cancels a running step", async () => {
    const controller = new AbortController();
    const ctx = { ...context(path.join(tmp, "app")), signal: controller.signal };
    const pending = driver.prepare(ctx, {
      ...basePlan,
      install: [{ command: "node", args: ["-e", "setInterval(()=>{},1000)"] }],
      start: { command: "node", args: [] },
    });
    setTimeout(() => controller.abort(), 300);
    await expect(pending).rejects.toBeInstanceOf(StepError);
  });
});
