import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plan } from "@selfhost/domain";
import type { DriverContext } from "@selfhost/plugin-sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { CliOptions, CliResult, DockerCli } from "./cli/docker-cli.js";
import {
  containerName,
  DockerDriver,
  exposedPort,
  imageName,
  volumeName,
} from "./docker-driver.js";

interface Call {
  args: string[];
  env?: Record<string, string>;
  /** The generated Dockerfile, read while `build` runs (it's deleted afterwards). */
  dockerfile?: string;
  ignore?: string | null;
}

/** A fake `docker` that records calls and answers from a script. */
function fakeCli(
  answer: (args: string[]) => Partial<CliResult> & { lines?: string[] } = () => ({}),
) {
  const calls: Call[] = [];
  const respond = (args: readonly string[], opts?: CliOptions) => {
    const call: Call = { args: [...args], ...(opts?.env && { env: opts.env }) };
    if (args[0] === "build") {
      const file = args[args.indexOf("--file") + 1]!;
      call.dockerfile = fs.readFileSync(file, "utf8");
      call.ignore = fs.existsSync(`${file}.dockerignore`)
        ? fs.readFileSync(`${file}.dockerignore`, "utf8")
        : null;
    }
    calls.push(call);
    return { exitCode: 0, stdout: "", stderr: "", lines: [], ...answer([...args]) };
  };
  const cli: DockerCli = {
    run: async (args, opts) => respond(args, opts),
    stream: async (args, onLine, opts) => {
      const r = respond(args, opts);
      for (const line of r.lines ?? []) onLine(line, "stdout");
      return r.exitCode;
    },
    interactive: () => {
      throw new Error("not used");
    },
  };
  return { cli, calls };
}

const plan: Plan = {
  detector: "node",
  confidence: 1,
  runtime: { name: "node", version: "22", source: "managed" },
  install: [{ command: "npm", args: ["ci"] }],
  build: [],
  start: { command: "node", args: ["server.js"] },
  workdir: "",
  ports: [{ name: "http", protocol: "http" }],
  env: [],
  notes: [],
};

describe("DockerDriver", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const project = (files: Record<string, string> = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-docker-project-"));
    dirs.push(dir);
    for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
    return dir;
  };
  const context = (sourceRoot: string, over: Partial<DriverContext> = {}) => {
    const lines: string[] = [];
    const ctx: DriverContext = {
      workspaceId: "ws1",
      serviceId: "Svc_1",
      deploymentId: "Dep9",
      sourceRoot,
      env: { PORT: "4100", API_KEY: "s3cret value" },
      restartPolicy: "on-failure",
      logDir: sourceRoot,
      signal: new AbortController().signal,
      log: (line) => lines.push(line),
      ...over,
    };
    return { ctx, lines };
  };

  it("builds a generated image, then runs it with the settings kept out of its arguments", async () => {
    const tempDir = project();
    const { cli, calls } = fakeCli((args) => (args[0] === "build" ? { lines: ["#1 DONE"] } : {}));
    const driver = new DockerDriver({ cli, tempDir });
    const { ctx, lines } = context(project({ "server.js": "" }));

    const artifact = await driver.prepare(ctx, plan);
    const build = calls[0]!;
    expect(build.args.slice(0, 1)).toEqual(["build"]);
    expect(build.args).toContain(imageName("Svc_1", "Dep9"));
    expect(build.args.at(-1)).toBe(ctx.sourceRoot);
    expect(build.dockerfile).toContain('CMD ["node","server.js"]');
    expect(build.ignore).toContain("node_modules");
    expect(lines).toContain("#1 DONE");
    expect(fs.readdirSync(tempDir)).toEqual([]); // generated files are cleaned up

    const handle = await driver.start(ctx, artifact, { cpus: 1.5, memoryBytes: 512 * 1024 ** 2 });
    expect(handle).toEqual({ driver: "docker", ref: "selfhost-svc_1" });
    const [rm, run] = calls.slice(1);
    expect(rm!.args).toEqual(["rm", "--force", "selfhost-svc_1"]);
    expect(run!.args).toEqual(
      expect.arrayContaining([
        "--restart",
        "on-failure",
        "--publish",
        "127.0.0.1:4100:4100",
        "--memory=536870912",
        "--memory-swap=536870912",
        "--cpus=1.5",
      ]),
    );
    expect(run!.args.join(" ")).not.toContain("s3cret");
    expect(run!.args).toEqual(expect.arrayContaining(["--env", "API_KEY", "--env", "PORT"]));
    expect(run!.env).toMatchObject({ API_KEY: "s3cret value", PORT: "4100" });
    expect(lines.at(-1)).toBe(
      "Started container selfhost-svc_1 (limited to 1.5 CPU, 512 MB memory)",
    );
  });

  it("pulls a ready-made image and keeps its data in the service's own volume", async () => {
    const { cli, calls } = fakeCli((args) =>
      args[0] === "pull" ? { lines: ["17.7-alpine: Pulling from library/postgres"] } : {},
    );
    const driver = new DockerDriver({ cli });
    const { ctx, lines } = context(project(), {
      env: { PORT: "41500", POSTGRES_PASSWORD: "s3cret value" },
    });
    const artifact = await driver.prepare(ctx, {
      ...plan,
      image: {
        name: "postgres:17.7-alpine",
        port: 5432,
        dataPath: "/var/lib/postgresql/data",
        args: ["postgres", "-c", "max_connections=50"],
      },
    });
    expect(calls[0]!.args).toEqual(["pull", "postgres:17.7-alpine"]);
    expect(calls.some((c) => c.args[0] === "build")).toBe(false);
    expect(lines).toContain("17.7-alpine: Pulling from library/postgres");

    await driver.start(ctx, artifact);
    const run = calls.find((c) => c.args[0] === "run")!;
    expect(run.args).toEqual(
      expect.arrayContaining([
        "--publish",
        "127.0.0.1:41500:5432",
        "--volume",
        `${volumeName("Svc_1")}:/var/lib/postgresql/data`,
      ]),
    );
    // The image comes after the options, and its arguments after it.
    expect(run.args.slice(-4)).toEqual([
      "postgres:17.7-alpine",
      "postgres",
      "-c",
      "max_connections=50",
    ]);
    expect(run.args.join(" ")).not.toContain("s3cret");
    expect(run.env).toMatchObject({ POSTGRES_PASSWORD: "s3cret value", PORT: "5432" });
  });

  it("forgets a removed service: its container, images and, when asked, its data", async () => {
    const { cli, calls } = fakeCli((args) =>
      args[0] === "images" ? { stdout: "abc\ndef\n" } : {},
    );
    const driver = new DockerDriver({ cli });
    await driver.forget("Svc_1", { data: false });
    expect(calls.map((c) => c.args[0])).toEqual(["rm", "images", "rmi"]);
    expect(calls[2]!.args).toEqual(["rmi", "--force", "abc", "def"]);
    calls.length = 0;
    await driver.forget("Svc_1", { data: true });
    expect(calls.at(-1)!.args).toEqual(["volume", "rm", "--force", volumeName("Svc_1")]);
  });

  it("uses the project's Dockerfile and its EXPOSEd port", async () => {
    const { cli, calls } = fakeCli();
    const driver = new DockerDriver({ cli });
    const root = project({ Dockerfile: "FROM nginx\nEXPOSE 8080\n", ".dockerignore": "x" });
    const { ctx } = context(root);
    const artifact = await driver.prepare(ctx, plan);
    expect(calls[0]!.args).toContain(path.join(root, "Dockerfile"));
    await driver.start(ctx, artifact);
    expect(calls.at(-1)!.args).toContain("127.0.0.1:4100:8080");
    expect(calls.at(-1)!.env).toMatchObject({ PORT: "8080" });
    expect(exposedPort("FROM x\n expose 3000/tcp")).toBe(3000);
  });

  it("explains failures in plain words", async () => {
    const failing = (args: string[]) =>
      args[0] === "build"
        ? { exitCode: 1 }
        : args[0] === "run"
          ? {
              exitCode: 125,
              stderr:
                "docker: Error response from daemon: driver failed: Bind for 127.0.0.1:4100 failed: port is already allocated.",
            }
          : {};
    const { cli } = fakeCli(failing);
    const driver = new DockerDriver({ cli, tempDir: project() });
    const { ctx } = context(project());
    await expect(driver.prepare(ctx, plan)).rejects.toThrow(
      "The Docker build failed (exit code 1)",
    );
    const artifact = {
      driver: "docker" as const,
      ref: JSON.stringify({ image: "i", containerPort: null }),
    };
    await expect(driver.start(ctx, artifact)).rejects.toThrow(
      "Port 4100 is already in use on this computer",
    );
  });

  it("reports status, stops gracefully and finds its containers again", async () => {
    const { cli, calls } = fakeCli((args) => {
      if (args[0] === "inspect") return { stdout: '{"Status":"exited","ExitCode":1}' };
      if (args[0] === "stop") return { exitCode: 1, stderr: "Error: No such container: x" };
      if (args[0] === "ps") return { stdout: "selfhost-a\nselfhost-b\n" };
      return {};
    });
    const driver = new DockerDriver({ cli });
    const { ctx } = context(project());
    const handle = { driver: "docker" as const, ref: containerName("Svc_1") };
    expect(await driver.status(ctx, handle)).toBe("crashed");
    await driver.stop(ctx, handle, { graceMs: 2500 }); // already gone: fine
    expect(calls.find((c) => c.args[0] === "stop")!.args).toEqual([
      "stop",
      "--time",
      "3",
      "selfhost-svc_1",
    ]);
    expect(await driver.reconcile(ctx)).toEqual([
      { driver: "docker", ref: "selfhost-a" },
      { driver: "docker", ref: "selfhost-b" },
    ]);
    expect(calls.at(-1)!.args).toEqual(
      expect.arrayContaining(["--filter", "label=selfhost.workspace=ws1"]),
    );
  });

  it("samples stats until the context is cancelled", async () => {
    const { cli } = fakeCli(() => ({
      stdout: '{"CPUPerc":"3.00%","MemUsage":"10MiB / 1GiB","PIDs":"2"}',
    }));
    const driver = new DockerDriver({ cli, statsIntervalMs: 1 });
    const controller = new AbortController();
    const { ctx } = context(project(), { signal: controller.signal });
    const samples = [];
    for await (const sample of driver.stats(ctx, { driver: "docker", ref: "c" })) {
      samples.push(sample);
      if (samples.length === 2) controller.abort();
    }
    expect(samples).toHaveLength(2);
    expect(samples[0]).toMatchObject({
      cpuPercent: 3,
      memoryBytes: 10 * 1024 ** 2,
      processCount: 2,
    });
  });

  it("samples every app container in three calls", async () => {
    const { cli, calls } = fakeCli((args) => {
      if (args[0] === "ps") {
        return {
          stdout: [
            "aaaaaaaaaaaa\tsvc-a\trunning\tUp 5 minutes",
            "bbbbbbbbbbbb\tsvc-b\texited\tExited (1) 1 minute ago",
            "cccccccccccc\tsvc-c\trunning\tUp 1 minute",
          ].join("\n"),
        };
      }
      if (args[0] === "inspect") {
        return {
          stdout: [
            `aaaaaaaaaaaa${"0".repeat(52)}\t2026-11-28T10:00:00.5Z\t2`,
            `cccccccccccc${"0".repeat(52)}\t2026-11-28T11:00:00Z\t0`,
          ].join("\n"),
        };
      }
      if (args[0] === "stats") {
        // svc-c is missing: its numbers stay unknown, not zero.
        return {
          stdout: JSON.stringify({
            ID: "aaaaaaaaaaaa",
            CPUPerc: "12.50%",
            MemUsage: "64MiB / 128MiB",
            PIDs: "3",
          }),
        };
      }
      return {};
    });
    const driver = new DockerDriver({ cli });
    const samples = await driver.sampleAll(context(project()).ctx);
    expect(samples.get("svc-a")).toMatchObject({
      status: "running",
      startedAt: Date.parse("2026-11-28T10:00:00.5Z"),
      restarts: 2,
      cpuPercent: 12.5,
      memoryBytes: 64 * 1024 ** 2,
      processCount: 3,
    });
    expect(samples.get("svc-b")).toMatchObject({ status: "crashed", restarts: 0 });
    expect(samples.get("svc-c")).toMatchObject({ status: "running" });
    expect(samples.get("svc-c")!.cpuPercent).toBeUndefined();
    expect(calls.map((c) => c.args[0])).toEqual(["ps", "inspect", "stats"]);
    expect(calls[2]!.args.slice(-2)).toEqual(["aaaaaaaaaaaa", "cccccccccccc"]);
  });

  it("lists every app's status in one call and follows logs", async () => {
    const { cli, calls } = fakeCli((args) => {
      if (args[0] === "ps") {
        return {
          stdout: [
            "svc-a\trunning\tUp 5 minutes",
            "svc-b\texited\tExited (137) 1 minute ago",
            "svc-c\texited\tExited (0) 2 hours ago",
            "svc-d\trunning\tUp 1 minute (unhealthy)",
          ].join("\n"),
        };
      }
      if (args[0] === "logs") {
        return {
          lines: ["2026-11-28T10:00:00.000000000Z one", "2026-11-28T10:00:01.000000000Z two"],
        };
      }
      return {};
    });
    const driver = new DockerDriver({ cli });
    const { ctx } = context(project());
    expect(Object.fromEntries(await driver.statuses(ctx))).toEqual({
      "svc-a": "running",
      "svc-b": "crashed",
      "svc-c": "stopped",
      "svc-d": "degraded",
    });
    expect(driver.handle("Svc_1")).toEqual({ driver: "docker", ref: "selfhost-svc_1" });

    const texts: string[] = [];
    const since = Date.parse("2026-11-28T09:59:00Z");
    for await (const chunk of driver.followLogs(ctx, driver.handle("Svc_1"), since)) {
      texts.push(chunk.text);
    }
    expect(texts).toEqual(["one", "two"]);
    expect(calls.at(-1)!.args).toEqual([
      "logs",
      "--follow",
      "--timestamps",
      "--since",
      "2026-11-28T09:59:00.000Z",
      "selfhost-svc_1",
    ]);
  });
});
