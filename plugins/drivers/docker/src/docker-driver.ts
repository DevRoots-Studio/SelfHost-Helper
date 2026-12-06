import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Plan } from "@selfhost/domain";
import type {
  Driver,
  DriverContext,
  ExecSession,
  LogChunk,
  PreparedArtifact,
  ResourceLimits,
  ResourceSample,
  RunHandle,
  RuntimeStatus,
} from "@selfhost/plugin-sdk";
import { DEFAULT_DOCKERIGNORE, generateDockerfile } from "./image/dockerfile.js";
import { createDockerCli, type DockerCli } from "./cli/docker-cli.js";
import {
  parseLogLine,
  parsePsLine,
  parseState,
  parseStats,
  statsContainerId,
} from "./cli/parse.js";

export interface DockerDriverOptions {
  /** Defaults to the `docker` command on PATH. */
  cli?: DockerCli;
  /** How often `stats` samples a container. */
  statsIntervalMs?: number;
  /** Where generated Dockerfiles are written while building (defaults to the OS temp folder). */
  tempDir?: string;
}

/** What `prepare` hands to `start`, serialized into the artifact ref. */
interface ImageSpec {
  image: string;
  /** Port inside the container when the image fixes it; otherwise the service's PORT. */
  containerPort: number | null;
  /** A ready-made image's data folder, kept in the service's own volume (ADR-0053). */
  dataPath?: string;
  /** Arguments after the image's entry point. */
  args?: string[];
}

/** The Docker volume a service's data lives in. */
export const volumeName = (serviceId: string) => `selfhost-${serviceId}-data`;

/** A container as the stats view sees it: status, start, restarts and resource use. */
export interface ContainerSample extends ResourceSample {
  status: RuntimeStatus;
  startedAt?: number;
  restarts: number;
}

const LABEL = "selfhost";
const RESTART: Record<DriverContext["restartPolicy"], string> = {
  never: "no",
  "on-failure": "on-failure",
  // Not "always": a container the user stopped stays stopped when Docker restarts.
  always: "unless-stopped",
};

/** Docker names allow [a-z0-9_.-]; ids are made safe and lower-case. */
const safe = (id: string) => id.toLowerCase().replace(/[^a-z0-9_.-]/g, "-");
export const containerName = (serviceId: string) => `selfhost-${safe(serviceId)}`;
export const imageName = (serviceId: string, deploymentId: string) =>
  `selfhost/${safe(serviceId)}:${safe(deploymentId) || "latest"}`;

function inside(root: string, relative: string): string {
  const resolved = path.resolve(root, relative);
  const rel = path.relative(root, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`"${relative}" is outside the project folder`);
  }
  return resolved;
}

const firstLine = (text: string) =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) ?? "";

/** The first `EXPOSE` port of a Dockerfile. */
export function exposedPort(dockerfile: string): number | null {
  const match = /^\s*EXPOSE\s+(\d+)/im.exec(dockerfile);
  return match ? Number(match[1]) : null;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/**
 * Runs apps as containers (ADR-0012): `prepare` builds an image from the project's own Dockerfile
 * or one generated from the plan; `start` runs it with the service's settings, port and CPU and
 * memory limits (ADR-0030). One container per service, named after it and labelled, so a daemon
 * restart finds it again.
 */
export class DockerDriver implements Driver {
  readonly id = "docker" as const;
  readonly supportsLimits = true;
  readonly requires = ["docker", "docker.engine"];
  readonly #cli: DockerCli;
  readonly #statsIntervalMs: number;
  readonly #tempDir: string;

  constructor(opts: DockerDriverOptions = {}) {
    this.#cli = opts.cli ?? createDockerCli();
    this.#statsIntervalMs = opts.statsIntervalMs ?? 2000;
    this.#tempDir = opts.tempDir ?? os.tmpdir();
  }

  async prepare(ctx: DriverContext, plan: Plan): Promise<PreparedArtifact> {
    if (plan.image) {
      // A ready-made image (a database): pulled, not built.
      ctx.log(`Getting ${plan.image.name}`);
      const code = await this.#cli.stream(
        ["pull", plan.image.name],
        (line, stream) => ctx.log(line, stream),
        { signal: ctx.signal, timeoutMs: 30 * 60_000 },
      );
      if (code !== 0) throw new Error(`Docker couldn't get ${plan.image.name} (exit code ${code})`);
      const spec: ImageSpec = {
        image: plan.image.name,
        containerPort: plan.image.port,
        ...(plan.image.dataPath && { dataPath: plan.image.dataPath }),
        ...(plan.image.args && { args: plan.image.args }),
      };
      return { driver: "docker", ref: JSON.stringify(spec) };
    }
    const workdir = inside(ctx.sourceRoot, plan.workdir);
    const image = imageName(ctx.serviceId, ctx.deploymentId);
    const own = path.join(workdir, "Dockerfile");
    let dockerfile: string;
    let context: string;
    let containerPort: number | null;
    let scratch: string | undefined;

    if (fs.existsSync(own)) {
      // The project's own Dockerfile wins (the "advanced" escape hatch of ADR-0012).
      ctx.log("Building with the project's Dockerfile");
      dockerfile = own;
      context = workdir;
      containerPort = exposedPort(fs.readFileSync(own, "utf8"));
    } else {
      const generated = generateDockerfile(plan);
      scratch = fs.mkdtempSync(path.join(this.#tempDir, "selfhost-docker-"));
      dockerfile = path.join(scratch, "Dockerfile");
      fs.writeFileSync(dockerfile, generated.dockerfile);
      // A Dockerfile-specific ignore file applies only when the project has no .dockerignore.
      if (!fs.existsSync(path.join(ctx.sourceRoot, ".dockerignore"))) {
        fs.writeFileSync(`${dockerfile}.dockerignore`, DEFAULT_DOCKERIGNORE);
      }
      ctx.log("Building with a Dockerfile made from the app's plan:");
      for (const line of generated.dockerfile.trimEnd().split("\n")) ctx.log(`  ${line}`);
      context = ctx.sourceRoot;
      containerPort = generated.fixedPort ?? null;
    }

    try {
      const code = await this.#cli.stream(
        [
          "build",
          "--file",
          dockerfile,
          "--tag",
          image,
          "--label",
          `${LABEL}.service=${ctx.serviceId}`,
          "--label",
          `${LABEL}.deployment=${ctx.deploymentId}`,
          context,
        ],
        (line, stream) => ctx.log(line, stream),
        { signal: ctx.signal, timeoutMs: 60 * 60_000 },
      );
      if (code !== 0) throw new Error(`The Docker build failed (exit code ${code})`);
    } finally {
      if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    }
    const spec: ImageSpec = { image, containerPort };
    return { driver: "docker", ref: JSON.stringify(spec) };
  }

  async start(
    ctx: DriverContext,
    artifact: PreparedArtifact,
    limits?: ResourceLimits,
  ): Promise<RunHandle> {
    const spec = JSON.parse(artifact.ref) as ImageSpec;
    const name = containerName(ctx.serviceId);
    await this.#cli.run(["rm", "--force", name]);

    const hostPort = ctx.env.PORT ? Number(ctx.env.PORT) : undefined;
    const containerPort = spec.containerPort ?? hostPort;
    // Values travel in the docker process's environment, not its arguments, so secrets never
    // show up in the process list.
    const env: Record<string, string> = {
      ...ctx.env,
      ...(containerPort !== undefined && { PORT: String(containerPort) }),
    };
    const args = [
      "run",
      "--detach",
      "--name",
      name,
      "--label",
      `${LABEL}.service=${ctx.serviceId}`,
      "--label",
      `${LABEL}.workspace=${ctx.workspaceId}`,
      "--label",
      `${LABEL}.deployment=${ctx.deploymentId}`,
      "--restart",
      RESTART[ctx.restartPolicy],
      ...Object.keys(env).flatMap((key) => ["--env", key]),
      // Only this computer reaches the app, as with native apps; tunnels and remote access
      // publish it further.
      ...(hostPort !== undefined && containerPort !== undefined
        ? ["--publish", `127.0.0.1:${hostPort}:${containerPort}`]
        : []),
      ...(limits?.memoryBytes
        ? [`--memory=${limits.memoryBytes}`, `--memory-swap=${limits.memoryBytes}`]
        : []),
      ...(limits?.cpus ? [`--cpus=${limits.cpus}`] : []),
      ...(spec.dataPath ? ["--volume", `${volumeName(ctx.serviceId)}:${spec.dataPath}`] : []),
      spec.image,
      ...(spec.args ?? []),
    ];
    const result = await this.#cli.run(args, { env });
    if (result.exitCode !== 0) {
      const reason = firstLine(result.stderr);
      throw new Error(
        /port is already allocated|address already in use/i.test(reason)
          ? `Port ${hostPort} is already in use on this computer`
          : `Docker couldn't start the app: ${reason || `exit code ${result.exitCode}`}`,
      );
    }
    const limitNote = [
      limits?.cpus && `${limits.cpus} CPU`,
      limits?.memoryBytes && `${Math.round(limits.memoryBytes / 1024 / 1024)} MB memory`,
    ]
      .filter(Boolean)
      .join(", ");
    ctx.log(`Started container ${name}${limitNote ? ` (limited to ${limitNote})` : ""}`);
    return { driver: "docker", ref: name };
  }

  async forget(serviceId: string, opts: { data: boolean }): Promise<void> {
    await this.#cli.run(["rm", "--force", containerName(serviceId)]);
    const images = await this.#cli.run([
      "images",
      "--quiet",
      "--filter",
      `label=${LABEL}.service=${serviceId}`,
    ]);
    const ids = images.stdout
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (ids.length) await this.#cli.run(["rmi", "--force", ...new Set(ids)]);
    if (opts.data) await this.#cli.run(["volume", "rm", "--force", volumeName(serviceId)]);
  }

  async stop(_ctx: DriverContext, handle: RunHandle, opts: { graceMs: number }): Promise<void> {
    const seconds = Math.max(1, Math.ceil(opts.graceMs / 1000));
    const result = await this.#cli.run(["stop", "--time", String(seconds), handle.ref], {
      timeoutMs: opts.graceMs + 30_000,
    });
    if (result.exitCode !== 0 && !/no such container/i.test(result.stderr)) {
      throw new Error(`Docker couldn't stop the app: ${firstLine(result.stderr)}`);
    }
  }

  async status(_ctx: DriverContext, handle: RunHandle): Promise<RuntimeStatus> {
    const result = await this.#cli.run(["inspect", "--format", "{{json .State}}", handle.ref]);
    if (result.exitCode !== 0) {
      return /no such (object|container)/i.test(result.stderr) ? "stopped" : "unknown";
    }
    return parseState(result.stdout);
  }

  async *logs(_ctx: DriverContext, handle: RunHandle): AsyncIterable<LogChunk> {
    const chunks: LogChunk[] = [];
    await this.#cli.stream(
      ["logs", "--timestamps", "--tail", "1000", handle.ref],
      (line, stream) => {
        const parsed = parseLogLine(line, stream);
        if (parsed) chunks.push(parsed);
      },
    );
    chunks.sort((a, b) => a.ts - b.ts);
    yield* chunks;
  }

  async *stats(ctx: DriverContext, handle: RunHandle): AsyncIterable<ResourceSample> {
    while (!ctx.signal.aborted) {
      const result = await this.#cli.run([
        "stats",
        "--no-stream",
        "--format",
        "{{json .}}",
        handle.ref,
      ]);
      // Unknown, never zero (ADR-0030): a failed sample yields only the time.
      yield result.exitCode === 0 ? parseStats(result.stdout, Date.now()) : { ts: Date.now() };
      await sleep(this.#statsIntervalMs, ctx.signal);
    }
  }

  async exec(
    _ctx: DriverContext,
    handle: RunHandle,
    command: readonly string[],
  ): Promise<ExecSession> {
    // `-t` needs a terminal on this side, which a daemon doesn't have: sessions are line based.
    const child = this.#cli.interactive(["exec", "--interactive", handle.ref, ...command]);
    const output = (async function* () {
      const queue: string[] = [];
      let wake: (() => void) | undefined;
      let open = 2;
      for (const s of [child.stdout, child.stderr]) {
        s.setEncoding("utf8");
        s.on("data", (d: string) => {
          queue.push(d);
          wake?.();
        });
        s.on("close", () => {
          open--;
          wake?.();
        });
      }
      while (open > 0 || queue.length > 0) {
        if (queue.length === 0) await new Promise<void>((r) => (wake = r));
        wake = undefined;
        while (queue.length > 0) yield queue.shift()!;
      }
    })();
    return {
      write: (data) => void child.stdin.write(data),
      output,
      close: async () => {
        child.stdin.end();
        child.kill();
      },
    };
  }

  handle(serviceId: string): RunHandle {
    return { driver: "docker", ref: containerName(serviceId) };
  }

  /**
   * One sample of every app container of a workspace, by service id, in three `docker` calls
   * (list, inspect, stats) however many apps run: the daemon's stats view polls this.
   */
  async sampleAll(
    ctx: Pick<DriverContext, "workspaceId" | "signal">,
  ): Promise<Map<string, ContainerSample>> {
    const list = await this.#cli.run(
      [
        "ps",
        "--all",
        "--filter",
        `label=${LABEL}.workspace=${ctx.workspaceId}`,
        "--format",
        `{{.ID}}\t{{.Label "${LABEL}.service"}}\t{{.State}}\t{{.Status}}`,
      ],
      { signal: ctx.signal },
    );
    if (list.exitCode !== 0) {
      throw new Error(`Docker couldn't list the apps: ${firstLine(list.stderr)}`);
    }
    const samples = new Map<string, ContainerSample>();
    const byId = new Map<string, ContainerSample>();
    for (const line of list.stdout.split(/\r?\n/)) {
      const [id, ...rest] = line.trim().split("\t");
      const parsed = id ? parsePsLine(rest.join("\t")) : undefined;
      if (!id || !parsed) continue;
      const sample: ContainerSample = { status: parsed.status, restarts: 0, ts: Date.now() };
      samples.set(parsed.serviceId, sample);
      if (parsed.status === "running" || parsed.status === "degraded") byId.set(id, sample);
    }
    const ids = [...byId.keys()];
    if (ids.length === 0) return samples;
    const [inspect, stats] = await Promise.all([
      this.#cli.run(
        ["inspect", "--format", "{{.Id}}\t{{.State.StartedAt}}\t{{.RestartCount}}", ...ids],
        { signal: ctx.signal },
      ),
      this.#cli.run(["stats", "--no-stream", "--format", "{{json .}}", ...ids], {
        signal: ctx.signal,
      }),
    ]);
    const find = (id: string) => byId.get(id) ?? byId.get(id.slice(0, 12));
    for (const line of inspect.stdout.split(/\r?\n/)) {
      const [id, startedAt, restarts] = line.trim().split("\t");
      const sample = id && find(id);
      if (!sample) continue;
      const started = Date.parse(startedAt ?? "");
      if (Number.isFinite(started) && started > 0) sample.startedAt = started;
      sample.restarts = Number.parseInt(restarts ?? "", 10) || 0;
    }
    // Unknown, never zero (ADR-0030): a container missing from the stats keeps only its status.
    for (const line of stats.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const id = statsContainerId(line);
      const sample = id && find(id);
      if (sample) Object.assign(sample, parseStats(line, sample.ts));
    }
    return samples;
  }

  async statuses(
    ctx: Pick<DriverContext, "workspaceId" | "signal">,
  ): Promise<Map<string, RuntimeStatus>> {
    const result = await this.#cli.run(
      [
        "ps",
        "--all",
        "--filter",
        `label=${LABEL}.workspace=${ctx.workspaceId}`,
        "--format",
        `{{.Label "${LABEL}.service"}}\t{{.State}}\t{{.Status}}`,
      ],
      { signal: ctx.signal },
    );
    if (result.exitCode !== 0) {
      throw new Error(`Docker couldn't list the apps: ${firstLine(result.stderr)}`);
    }
    const map = new Map<string, RuntimeStatus>();
    for (const line of result.stdout.split(/\r?\n/)) {
      const parsed = parsePsLine(line);
      if (parsed) map.set(parsed.serviceId, parsed.status);
    }
    return map;
  }

  followLogs(ctx: DriverContext, handle: RunHandle, sinceMs: number): AsyncIterable<LogChunk> {
    const cli = this.#cli;
    return (async function* () {
      const queue: LogChunk[] = [];
      let wake: (() => void) | undefined;
      let done = false;
      const finished = cli
        .stream(
          [
            "logs",
            "--follow",
            "--timestamps",
            "--since",
            new Date(sinceMs).toISOString(),
            handle.ref,
          ],
          (line, stream) => {
            const chunk = parseLogLine(line, stream);
            if (!chunk) return;
            queue.push(chunk);
            wake?.();
          },
          // Follows for as long as the container runs.
          { signal: ctx.signal, timeoutMs: 2_147_483_647 },
        )
        .catch(() => -1)
        .finally(() => {
          done = true;
          wake?.();
        });
      while (!done || queue.length > 0) {
        if (queue.length === 0 && !done) await new Promise<void>((r) => (wake = r));
        wake = undefined;
        while (queue.length > 0) yield queue.shift()!;
      }
      await finished;
    })();
  }

  async reconcile(ctx: Pick<DriverContext, "workspaceId" | "signal">): Promise<RunHandle[]> {
    const result = await this.#cli.run(
      ["ps", "--filter", `label=${LABEL}.workspace=${ctx.workspaceId}`, "--format", "{{.Names}}"],
      { signal: ctx.signal },
    );
    if (result.exitCode !== 0) return [];
    return result.stdout
      .split(/\r?\n/)
      .map((n) => n.trim())
      .filter(Boolean)
      .map((ref) => ({ driver: "docker" as const, ref }));
  }
}
