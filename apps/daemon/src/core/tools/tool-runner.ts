import { spawn } from "node:child_process";
import path from "node:path";

export type ToolFailure = "not-found" | "timeout" | "cancelled" | "permission" | "failed";

/** A tool that couldn't run to completion (a non-zero exit is a result, not an error). */
export class ToolError extends Error {
  constructor(
    readonly reason: ToolFailure,
    message: string,
  ) {
    super(message);
    this.name = "ToolError";
  }
}

export interface ToolResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  /** Output beyond `maxOutputBytes` was dropped. */
  truncated: boolean;
}

export interface RunOptions {
  cwd?: string;
  /** Added to the daemon's environment and the non-interactive defaults. */
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Per stream; the rest is dropped (default 1 MiB). */
  maxOutputBytes?: number;
}

export type ToolRunner = (
  file: string,
  args: readonly string[],
  opts?: RunOptions,
) => Promise<ToolResult>;

/** Nothing a tool asks for can be answered: fail fast instead of hanging (10-toolchain). */
export const NON_INTERACTIVE_ENV: NodeJS.ProcessEnv = {
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  DOCKER_CLI_HINTS: "false",
  NO_COLOR: "1",
};

/** Characters cmd.exe treats specially; batch files can't receive them safely. */
const CMD_UNSAFE = /["%!^&|<>\r\n]/;

/**
 * Run an external tool (ADR-0015): argument arrays only and no shell, so user input can never
 * become a command; a timeout, cancellation and capped output.
 */
export const runTool: ToolRunner = (file, args, opts = {}) => {
  const timeoutMs = opts.timeoutMs ?? 30_000;
  const max = opts.maxOutputBytes ?? 1024 * 1024;
  let command = file;
  let argv = [...args];
  let verbatim = false;
  // Windows can't start .cmd/.bat files without cmd.exe (e.g. npm.cmd, pnpm.cmd).
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(file)) {
    const unsafe = [file, ...args].find((a) => CMD_UNSAFE.test(a));
    if (unsafe !== undefined) {
      return Promise.reject(
        new ToolError(
          "failed",
          `Refusing to pass ${JSON.stringify(unsafe)} to ${path.basename(file)}`,
        ),
      );
    }
    const quote = (a: string) => (/[\s]/.test(a) || a === "" ? `"${a}"` : a);
    command = process.env.ComSpec ?? "cmd.exe";
    argv = ["/d", "/s", "/c", `"${[file, ...args].map(quote).join(" ")}"`];
    verbatim = true;
  }

  return new Promise<ToolResult>((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new ToolError("cancelled", `${path.basename(file)} was cancelled`));
      return;
    }
    const child = spawn(command, argv, {
      cwd: opts.cwd,
      env: { ...process.env, ...NON_INTERACTIVE_ENV, ...opts.env },
      shell: false,
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = { stdout: [] as Buffer[], stderr: [] as Buffer[], size: { stdout: 0, stderr: 0 } };
    let truncated = false;
    const collect = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
      const room = max - out.size[stream];
      if (room <= 0) {
        truncated = true;
        return;
      }
      if (chunk.length > room) truncated = true;
      const kept = chunk.subarray(0, room);
      out[stream].push(kept);
      out.size[stream] += kept.length;
    };
    child.stdout.on("data", collect("stdout"));
    child.stderr.on("data", collect("stderr"));

    let failure: ToolError | undefined;
    const stop = (error: ToolError) => {
      failure ??= error;
      child.kill();
    };
    const timer = setTimeout(
      () =>
        stop(new ToolError("timeout", `${path.basename(file)} took longer than ${timeoutMs} ms`)),
      timeoutMs,
    );
    const onAbort = () => stop(new ToolError("cancelled", `${path.basename(file)} was cancelled`));
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    };

    child.on("error", (error: NodeJS.ErrnoException) => {
      done();
      const reason: ToolFailure =
        error.code === "ENOENT" ? "not-found" : error.code === "EACCES" ? "permission" : "failed";
      reject(new ToolError(reason, `Couldn't run ${path.basename(file)}: ${error.message}`));
    });
    child.on("close", (code) => {
      done();
      if (failure) {
        reject(failure);
        return;
      }
      resolve({
        exitCode: code ?? -1,
        stdout: Buffer.concat(out.stdout).toString("utf8"),
        stderr: Buffer.concat(out.stderr).toString("utf8"),
        truncated,
      });
    });
  });
};

/** Why a tool failed, from what it printed — for messages and fix suggestions. */
export function classifyOutput(
  text: string,
): "auth-required" | "network" | "permission" | undefined {
  if (/not logged in|log ?in|authenticat|credentials|unauthori[sz]ed|\b401\b|\b403\b/i.test(text)) {
    return "auth-required";
  }
  if (
    /could not resolve|network|timed? ?out|connection refused|ENOTFOUND|ECONNREFUSED/i.test(text)
  ) {
    return "network";
  }
  if (/permission denied|access is denied|EACCES|EPERM/i.test(text)) return "permission";
  return undefined;
}
