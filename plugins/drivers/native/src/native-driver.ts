import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plan } from "@selfhost/domain";
import {
  fillPlaceholders,
  type Driver,
  type DriverContext,
  type ExecSession,
  type LogChunk,
  type PreparedArtifact,
  type ResolvedCommand,
  type ResourceSample,
  type RunHandle,
  type RuntimeProvider,
  type RuntimeStatus,
} from "@selfhost/plugin-sdk";
import { tailLogs, type ProcessState } from "@selfhost/supervisor-protocol";
import { withPath } from "./env/process-env.js";
import { StepError, runStep } from "./steps/run-step.js";
import { HINT_LINES, stepHint } from "./steps/step-hints.js";
import { SupervisorError, type SupervisorClient } from "./supervisor/supervisor-client.js";

/**
 * Bundled static file server, run with node for static-output services. From source (tests)
 * Node runs the .ts file directly (type stripping); from the build, the compiled .js.
 */
export const STATIC_SERVER_SCRIPT = fileURLToPath(
  new URL(
    import.meta.url.endsWith(".ts") ? "./static/static-server.ts" : "./static/static-server.js",
    import.meta.url,
  ),
);

export interface NativeDriverOptions {
  /** The (possibly reconnected) supervisor connection. */
  supervisor(): Promise<SupervisorClient>;
  runtimes: RuntimeProvider;
  /** Environment steps and apps start from: the daemon's, minus its own settings. */
  baseEnv: Readonly<Record<string, string>>;
  /**
   * How to run the static file server; the folder to serve is added as the last argument. By
   * default the daemon's own Node runs {@link STATIC_SERVER_SCRIPT}; the single-file engine runs
   * itself with `static-server`.
   */
  staticServer?: { command: string; args: readonly string[] };
}

/** What `prepare` hands to `start`, serialized into the artifact ref. */
interface LaunchSpec {
  command: string;
  args: string[];
  cwd: string;
  pathDirs: string[];
  /** Settings from the runtime (e.g. PYTHONUNBUFFERED); the app's own settings win. */
  env?: Record<string, string>;
  /** Node apps run with NODE_ENV=production unless the user set it. */
  production: boolean;
}

/** Apps run here listen on this computer only; tunnels and the proxy reach them locally. */
const NATIVE_HOST = "127.0.0.1";

const STATUS: Record<ProcessState["state"], RuntimeStatus> = {
  starting: "starting",
  running: "running",
  stopping: "stopping",
  exited: "stopped",
  crashed: "crashed",
};

/** Resolve a plan-relative folder, refusing anything outside the source root. */
function inside(root: string, relative: string): string {
  const resolved = path.resolve(root, relative);
  const rel = path.relative(root, resolved);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`"${relative}" is outside the project folder`);
  }
  return resolved;
}

const show = (step: { command: string; args: readonly string[] }) =>
  [step.command, ...step.args].join(" ");

/**
 * Runs apps as native processes (ADR-0012, ADR-0013): install/build steps run here with the
 * plan's runtime, and the long-running process is handed to selfhost-supervisor so it survives
 * daemon restarts. One supervised process per service, keyed by service id.
 */
export class NativeDriver implements Driver {
  readonly id = "native" as const;
  readonly supportsLimits = false;
  readonly requires = [];
  readonly #opts: NativeDriverOptions;

  constructor(opts: NativeDriverOptions) {
    this.#opts = opts;
  }

  async prepare(ctx: DriverContext, plan: Plan): Promise<PreparedArtifact> {
    const workdir = inside(ctx.sourceRoot, plan.workdir);
    const options = { signal: ctx.signal, log: (line: string) => ctx.log(line) };
    const runtime = await this.#opts.runtimes.ensure(plan.runtime, {
      ...options,
      workdir,
      ...(plan.packageManager && { packageManager: plan.packageManager }),
    });
    if (plan.runtime) ctx.log(`Using ${runtime.name} ${runtime.version} (${runtime.source})`);
    const env = withPath({ ...this.#opts.baseEnv, ...runtime.env, ...ctx.env }, runtime.pathDirs);

    for (const [phase, steps] of [
      ["Installing", plan.install],
      ["Building", plan.build],
    ] as const) {
      for (const step of steps) {
        ctx.log(`${phase}: ${show(step)}`);
        const command = await runtime.resolve(step, options);
        const recent: string[] = [];
        try {
          await runStep(command, {
            cwd: step.cwd ? inside(workdir, step.cwd) : workdir,
            env,
            signal: ctx.signal,
            log: (line, stream) => {
              recent.push(line);
              if (recent.length > HINT_LINES) recent.shift();
              ctx.log(line, stream);
            },
          });
        } catch (error) {
          if (error instanceof StepError && error.exitCode !== null) {
            const hint = stepHint({
              runtime: plan.runtime?.name,
              platform: process.platform,
              lines: recent,
            });
            if (hint) throw new StepError(`${error.message}. ${hint}`, error.exitCode);
          }
          throw error;
        }
      }
    }

    let launch: ResolvedCommand;
    let cwd = workdir;
    if (plan.start) {
      launch = await runtime.resolve(plan.start, options);
      if (plan.start.cwd) cwd = inside(workdir, plan.start.cwd);
    } else if (plan.staticOutput !== undefined) {
      const root = inside(workdir, plan.staticOutput);
      const server = this.#opts.staticServer ?? {
        command: process.execPath,
        args: [STATIC_SERVER_SCRIPT],
      };
      launch = { command: server.command, args: [...server.args, root] };
    } else {
      throw new Error("The plan has no start command and no static files to serve");
    }
    const spec: LaunchSpec = {
      ...launch,
      cwd,
      pathDirs: [...runtime.pathDirs],
      ...(runtime.env && { env: { ...runtime.env } }),
      production: plan.runtime?.name === "node",
    };
    return { driver: "native", ref: JSON.stringify(spec) };
  }

  async start(ctx: DriverContext, artifact: PreparedArtifact): Promise<RunHandle> {
    const spec = JSON.parse(artifact.ref) as LaunchSpec;
    const env = withPath(
      {
        ...this.#opts.baseEnv,
        ...spec.env,
        ...(spec.production && { NODE_ENV: "production" }),
        ...ctx.env,
      },
      spec.pathDirs,
    );
    const args = fillPlaceholders(spec.args, { host: NATIVE_HOST, port: ctx.env.PORT });
    const supervisor = await this.#opts.supervisor();
    await supervisor.start({
      id: ctx.serviceId,
      command: spec.command,
      args,
      cwd: spec.cwd,
      env,
      restartPolicy: ctx.restartPolicy,
      logDir: ctx.logDir,
      deploymentId: ctx.deploymentId,
      pty: false,
    });
    return { driver: "native", ref: ctx.serviceId };
  }

  async stop(_ctx: DriverContext, handle: RunHandle, opts: { graceMs: number }): Promise<void> {
    const supervisor = await this.#opts.supervisor();
    try {
      await supervisor.stop(handle.ref, opts.graceMs);
    } catch (error) {
      if (!(error instanceof SupervisorError && error.code === "NOT_FOUND")) throw error;
    }
  }

  async status(_ctx: DriverContext, handle: RunHandle): Promise<RuntimeStatus> {
    const supervisor = await this.#opts.supervisor();
    const process = (await supervisor.list()).find((p) => p.id === handle.ref);
    return process ? STATUS[process.state] : "stopped";
  }

  async *logs(ctx: DriverContext): AsyncIterable<LogChunk> {
    for (const line of tailLogs(ctx.logDir, 1000).lines) {
      yield { ts: line.ts, stream: line.stream, text: line.text };
    }
  }

  // Per-process resource accounting arrives with the native addon (08-execution).
  // eslint-disable-next-line require-yield
  async *stats(): AsyncIterable<ResourceSample> {
    return;
  }

  exec(): Promise<ExecSession> {
    return Promise.reject(new Error("Running commands inside apps isn't supported yet"));
  }

  handle(serviceId: string): RunHandle {
    return { driver: "native", ref: serviceId };
  }

  async statuses(): Promise<Map<string, RuntimeStatus>> {
    const supervisor = await this.#opts.supervisor();
    return new Map((await supervisor.list()).map((p) => [p.id, STATUS[p.state]]));
  }

  async reconcile(): Promise<RunHandle[]> {
    const supervisor = await this.#opts.supervisor();
    return (await supervisor.list())
      .filter((p) => p.state !== "exited" && p.state !== "crashed")
      .map((p) => ({ driver: "native" as const, ref: p.id }));
  }
}
