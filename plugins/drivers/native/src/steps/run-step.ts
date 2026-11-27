import { spawn } from "node:child_process";
import type { ResolvedCommand } from "@selfhost/plugin-sdk";
import { signalTree } from "@selfhost/supervisor-protocol";

export class StepError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
  ) {
    super(message);
    this.name = "StepError";
  }
}

/**
 * Run one install/build step to completion (10-toolchain "tool execution wrapper"): argument
 * arrays only, output streamed line by line, non-interactive, cancelled with the whole tree.
 */
export function runStep(
  command: ResolvedCommand,
  opts: {
    cwd: string;
    env: Record<string, string>;
    signal: AbortSignal;
    log(line: string, stream: "stdout" | "stderr"): void;
  },
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal.aborted) {
      reject(new StepError("Cancelled", null));
      return;
    }
    const child = spawn(command.command, command.args, {
      cwd: opts.cwd,
      // Nothing may wait for input; CI=1 also quiets progress bars in most tools.
      env: { ...opts.env, CI: "1", npm_config_yes: "true", GIT_TERMINAL_PROMPT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const partial = { stdout: "", stderr: "" };
    const onData = (stream: "stdout" | "stderr") => (chunk: string) => {
      const lines = (partial[stream] + chunk).split(/\r?\n/);
      partial[stream] = lines.pop() ?? "";
      for (const line of lines) opts.log(line, stream);
    };
    child.stdout.setEncoding("utf8").on("data", onData("stdout"));
    child.stderr.setEncoding("utf8").on("data", onData("stderr"));

    const abort = () => {
      if (child.pid !== undefined) void signalTree(child.pid, true);
    };
    opts.signal.addEventListener("abort", abort, { once: true });

    child.once("error", (error) => {
      opts.signal.removeEventListener("abort", abort);
      reject(new StepError(`Couldn't run ${command.command}: ${error.message}`, null));
    });
    child.once("close", (code) => {
      opts.signal.removeEventListener("abort", abort);
      for (const stream of ["stdout", "stderr"] as const) {
        if (partial[stream]) opts.log(partial[stream], stream);
      }
      if (opts.signal.aborted) reject(new StepError("Cancelled", code));
      else if (code === 0) resolve();
      else reject(new StepError(`Exited with code ${code ?? "unknown"}`, code));
    });
  });
}
