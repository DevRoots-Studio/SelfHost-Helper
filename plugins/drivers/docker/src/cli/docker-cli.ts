import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliOptions {
  signal?: AbortSignal;
  /** Default 60 s; builds and log follows pass their own. */
  timeoutMs?: number;
  /** Added to the command's environment, e.g. values passed on with `--env KEY`. */
  env?: Record<string, string>;
}

/**
 * The Docker command line (also Podman's, which accepts the same commands). Argument arrays only:
 * nothing from a plan or a user ever passes through a shell (06-security).
 */
export interface DockerCli {
  run(args: readonly string[], opts?: CliOptions): Promise<CliResult>;
  /** Runs to the end, handing over output line by line (builds); resolves to the exit code. */
  stream(
    args: readonly string[],
    onLine: (line: string, stream: "stdout" | "stderr") => void,
    opts?: CliOptions,
  ): Promise<number>;
  /** A long-lived process with open stdin (exec sessions). */
  interactive(args: readonly string[]): ChildProcessWithoutNullStreams;
}

/** Thrown when `docker` itself can't be started. */
export class DockerUnavailableError extends Error {
  readonly code = "DOCKER_UNAVAILABLE";
}

/** How long to wait for the rest of docker's output after it exits. */
const EXIT_DRAIN_MS = 1000;

export function createDockerCli(
  binary = "docker",
  env: NodeJS.ProcessEnv = process.env,
): DockerCli {
  const spawnDocker = (args: readonly string[], extra: Record<string, string> = {}) =>
    spawn(binary, [...args], {
      env: { ...env, ...extra, DOCKER_CLI_HINTS: "false", BUILDKIT_PROGRESS: "plain" },
      shell: false,
      windowsHide: true,
    });

  const stream: DockerCli["stream"] = (args, onLine, opts = {}) =>
    new Promise((resolve, reject) => {
      const child = spawnDocker(args, opts.env);
      child.stdin.end();
      let failure: Error | undefined;
      const stop = (error: Error) => {
        failure ??= error;
        child.kill();
      };
      const timer = setTimeout(
        () => stop(new Error(`docker ${args[0]} took too long`)),
        opts.timeoutMs ?? 60_000,
      );
      const onAbort = () => stop(new Error(`docker ${args[0]} was cancelled`));
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      for (const name of ["stdout", "stderr"] as const) {
        let rest = "";
        child[name].setEncoding("utf8");
        child[name].on("data", (chunk: string) => {
          const lines = (rest + chunk).split(/\r?\n/);
          rest = lines.pop() ?? "";
          for (const line of lines) onLine(line, name);
        });
        child[name].on("end", () => {
          if (rest) onLine(rest, name);
        });
      }
      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
        reject(
          error.code === "ENOENT"
            ? new DockerUnavailableError("Docker isn't installed on this computer")
            : error,
        );
      });
      let settled = false;
      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(drain);
        opts.signal?.removeEventListener("abort", onAbort);
        if (failure) reject(failure);
        else resolve(code ?? -1);
      };
      // Normally the output ends with the process. Something docker started (a plugin, a
      // credential helper) can keep the pipes open though: once docker exits, wait briefly for
      // the rest of its output, then return rather than hang.
      let drain: NodeJS.Timeout | undefined;
      child.on("exit", (code) => {
        drain = setTimeout(() => {
          for (const name of ["stdout", "stderr"] as const) child[name].destroy();
          finish(code);
        }, EXIT_DRAIN_MS);
      });
      child.on("close", (code) => finish(code));
    });

  return {
    stream,
    async run(args, opts) {
      const out: string[] = [];
      const err: string[] = [];
      const exitCode = await stream(
        args,
        (line, s) => (s === "stdout" ? out : err).push(line),
        opts,
      );
      return { exitCode, stdout: out.join("\n"), stderr: err.join("\n") };
    },
    interactive: (args) => spawnDocker(args),
  };
}
