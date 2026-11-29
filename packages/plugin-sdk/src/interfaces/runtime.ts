import type { PlanRuntime, Step } from "@selfhost/domain";

/** A command ready to spawn: an executable path and its arguments (never a shell string). */
export interface ResolvedCommand {
  command: string;
  args: string[];
}

/** An installed runtime (managed or system) that steps and the app run with (10-toolchain). */
export interface RuntimeEnvironment {
  name: string;
  /** The exact version in use, e.g. "24.11.1". */
  version: string;
  source: "managed" | "system";
  /** Put first on the app's PATH; the user's global PATH is never changed. */
  pathDirs: readonly string[];
  /** Settings install steps and the app run with (e.g. where a managed Python lives). */
  env?: Readonly<Record<string, string>>;
  /**
   * Turn a plan step's command ("node", "npm", "pnpm" …) into something spawnable, installing
   * a managed tool (e.g. pnpm) on first use.
   */
  resolve(step: Step, opts: RuntimeOptions): Promise<ResolvedCommand>;
}

export interface RuntimeOptions {
  signal: AbortSignal;
  log(line: string): void;
}

/** Provided by the daemon's toolchain module; drivers ask it for a plan's runtime. */
export interface RuntimeProvider {
  /**
   * `undefined` runtime = plain commands from PATH (e.g. a custom command). `packageManager` is
   * the plan's pinned one ("pnpm@9.12.0"), used when a step runs it. `workdir` is the app's
   * folder, for runtimes that keep per-app environments in it (Python's `.venv`).
   */
  ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { packageManager?: string; workdir?: string },
  ): Promise<RuntimeEnvironment>;
}
