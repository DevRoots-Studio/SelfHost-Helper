import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { PlanRuntime, Step } from "@selfhost/domain";
import type {
  ResolvedCommand,
  RuntimeEnvironment,
  RuntimeOptions,
  RuntimeProvider,
} from "@selfhost/plugin-sdk";
import { UV_VERSION, installUv } from "./uv-install.js";

/** Runs uv and returns what it printed; rejects with uv's own message when it fails. */
export type UvRunner = (
  uv: string,
  args: readonly string[],
  opts: { env: NodeJS.ProcessEnv; signal: AbortSignal },
) => Promise<string>;

export interface PythonRuntimeOptions {
  /** `<dataDir>`: Pythons go to `runtimes/python`, uv to `tools/uv`, downloads to `cache/uv`. */
  dataDir: string;
  /** uv release downloads (default GitHub); for air-gapped installs and tests. */
  uvMirror?: string;
  uvVersion?: string;
  fetch?: typeof fetch;
  /** Used to run uv (tests replace it). */
  run?: UvRunner;
  /** Base environment uv runs with (PATH, proxies …). */
  env?: () => NodeJS.ProcessEnv;
}

const runUv: UvRunner = (uv, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(
      uv,
      [...args],
      { env: opts.env, signal: opts.signal, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        const detail = (stderr || stdout || error.message)
          .trim()
          .split(/\r?\n/)
          .slice(-3)
          .join(" ");
        reject(new Error(detail, { cause: error }));
      },
    );
  });

/** Commands that make the app's .venv; they get the managed interpreter unless told otherwise. */
const MAKES_VENV = new Set(["venv", "sync", "run"]);

/**
 * `uv venv` → `uv venv --python <managed>`. Only for commands that create the environment:
 * `uv pip` must keep finding the app's .venv, which a global UV_PYTHON would override.
 */
export function withInterpreter(args: readonly string[], interpreter: string): string[] {
  const [sub, ...rest] = args;
  if (!sub || !MAKES_VENV.has(sub)) return [...args];
  if (rest.some((a) => a === "--python" || a === "-p" || a.startsWith("--python="))) {
    return [...args];
  }
  return [sub, "--python", interpreter, ...rest];
}

/** `.venv/bin` (or `.venv\Scripts` on Windows) inside an app folder. */
export const venvBin = (workdir: string, platform: string = process.platform) =>
  path.join(workdir, ".venv", platform === "win32" ? "Scripts" : "bin");

interface Interpreter {
  executable: string;
  version: string;
  source: "managed" | "system";
}

/**
 * Managed Python (10-toolchain, ADR-0037): uv is downloaded and verified, and it installs the
 * Python a plan asks for under the data dir. Each app gets its own `.venv` inside its folder;
 * nothing is put on (or taken from) the user's PATH, and no `python` launchers are installed.
 */
export class PythonRuntimeProvider implements RuntimeProvider {
  readonly #opts: PythonRuntimeOptions;
  readonly #run: UvRunner;
  #uv: Promise<string> | undefined;
  readonly #interpreters = new Map<string, Promise<Interpreter>>();

  constructor(opts: PythonRuntimeOptions) {
    this.#opts = opts;
    this.#run = opts.run ?? runUv;
  }

  /** What uv needs to keep everything inside the data dir. */
  get #uvEnv(): Record<string, string> {
    const data = this.#opts.dataDir;
    return {
      UV_PYTHON_INSTALL_DIR: path.join(data, "runtimes", "python"),
      UV_PYTHON_BIN_DIR: path.join(data, "runtimes", "python", "bin"),
      UV_CACHE_DIR: path.join(data, "cache", "uv"),
      UV_TOOL_DIR: path.join(data, "tools", "uv-tools"),
      UV_NO_PROGRESS: "1",
      UV_NO_CONFIG: "1",
    };
  }

  #env(extra: Record<string, string>): NodeJS.ProcessEnv {
    return { ...(this.#opts.env?.() ?? process.env), ...this.#uvEnv, ...extra };
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "python") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by Python`);
    }
    const uv = await this.#ensureUv(opts);
    const python = await this.#interpreter(uv, runtime.version, runtime.flexible === true, opts);
    const bin = opts.workdir ? venvBin(opts.workdir) : undefined;
    const exe = (name: string) => (process.platform === "win32" ? `${name}.exe` : name);
    const inVenv = (name: string) => {
      const candidate = bin && path.join(bin, exe(name));
      return candidate && fs.existsSync(candidate) ? candidate : undefined;
    };

    const resolve = (step: Step): Promise<ResolvedCommand> => {
      const args = [...step.args];
      switch (step.command) {
        case "uv":
          return Promise.resolve({ command: uv, args: withInterpreter(args, python.executable) });
        case "pip":
        case "pip3":
          // A uv virtual environment has no pip; uv's pip interface does the same job.
          return Promise.resolve({ command: uv, args: ["pip", ...args] });
        case "python":
        case "python3":
          return Promise.resolve({
            command: inVenv("python") ?? python.executable,
            args,
          });
        default:
          return Promise.resolve({ command: inVenv(step.command) ?? step.command, args });
      }
    };

    return {
      name: "python",
      version: python.version,
      source: python.source,
      pathDirs: [...(bin ? [bin] : []), path.dirname(uv)],
      env: {
        ...this.#uvEnv,
        // Never download another Python behind our back.
        UV_PYTHON_DOWNLOADS: "never",
        // Logs show up as they're printed, not when a buffer fills.
        PYTHONUNBUFFERED: "1",
        ...(opts.workdir && { VIRTUAL_ENV: path.join(opts.workdir, ".venv") }),
      },
      resolve,
    };
  }

  #ensureUv(opts: RuntimeOptions): Promise<string> {
    this.#uv ??= installUv({
      dir: path.join(this.#opts.dataDir, "tools", "uv"),
      version: this.#opts.uvVersion ?? UV_VERSION,
      ...(this.#opts.uvMirror && { mirror: this.#opts.uvMirror }),
      fetch: this.#opts.fetch ?? globalThis.fetch,
      signal: opts.signal,
      log: opts.log,
    }).catch((error: unknown) => {
      this.#uv = undefined;
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Couldn't get uv, which runs Python apps: ${reason}`, { cause: error });
    });
    return this.#uv;
  }

  /** One lookup per requested version at a time, shared by concurrent deployments. */
  #interpreter(
    uv: string,
    version: string,
    flexible: boolean,
    opts: RuntimeOptions,
  ): Promise<Interpreter> {
    const key = `${version}${flexible ? "~" : ""}`;
    let pending = this.#interpreters.get(key);
    if (!pending) {
      pending = this.#locate(uv, version, flexible, opts).finally(() =>
        this.#interpreters.delete(key),
      );
      this.#interpreters.set(key, pending);
    }
    return pending;
  }

  async #find(uv: string, request: string | undefined, managed: boolean, signal: AbortSignal) {
    const out = await this.#run(
      uv,
      [
        "python",
        "find",
        ...(request ? [request] : []),
        managed ? "--managed-python" : "--no-managed-python",
        "--show-version",
      ],
      { env: this.#env({ UV_PYTHON_DOWNLOADS: "never" }), signal },
    );
    const version = out.trim().split(/\r?\n/).at(-1)?.trim() ?? "";
    const executable = (
      await this.#run(
        uv,
        [
          "python",
          "find",
          ...(request ? [request] : []),
          managed ? "--managed-python" : "--no-managed-python",
        ],
        { env: this.#env({ UV_PYTHON_DOWNLOADS: "never" }), signal },
      )
    )
      .trim()
      .split(/\r?\n/)
      .at(-1)
      ?.trim();
    if (!executable || !/^\d+\.\d+\.\d+/.test(version)) throw new Error("uv found no Python");
    return { executable, version };
  }

  async #locate(
    uv: string,
    version: string,
    flexible: boolean,
    opts: RuntimeOptions,
  ): Promise<Interpreter> {
    // Already installed: no download, and nothing to say.
    try {
      return { ...(await this.#find(uv, version, true, opts.signal)), source: "managed" };
    } catch {
      // not yet
    }
    let installError: unknown;
    try {
      opts.log(`Getting Python ${version}…`);
      await this.#run(
        uv,
        [
          "python",
          "install",
          version,
          "--no-bin",
          ...(process.platform === "win32" ? ["--no-registry"] : []),
        ],
        { env: this.#env({}), signal: opts.signal },
      );
    } catch (error) {
      installError = error;
    }
    try {
      return { ...(await this.#find(uv, version, true, opts.signal)), source: "managed" };
    } catch {
      // fall through
    }
    if (flexible) {
      try {
        const found = await this.#find(uv, undefined, true, opts.signal);
        opts.log(`Using already installed Python ${found.version} (couldn't get ${version})`);
        return { ...found, source: "managed" };
      } catch {
        // fall through
      }
    }
    try {
      const found = await this.#find(uv, flexible ? undefined : version, false, opts.signal);
      opts.log(`Couldn't get Python ${version}, so using the Python already on this computer`);
      return { ...found, source: "system" };
    } catch {
      // fall through
    }
    const reason = installError instanceof Error ? installError.message : "not found";
    throw new Error(`Python ${version} isn't available: ${reason}`, { cause: installError });
  }
}
