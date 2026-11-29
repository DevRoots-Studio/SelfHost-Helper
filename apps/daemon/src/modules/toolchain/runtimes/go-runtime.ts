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
import {
  GO_DIST,
  goExecutable,
  goParts,
  installGo,
  installedGoVersions,
  pickGoRelease,
  satisfies,
  type GoRelease,
} from "./go-install.js";

export interface GoRuntimeOptions {
  /** `<dataDir>`: Go goes to `runtimes/go`, modules and build cache to `cache/go`. */
  dataDir: string;
  /** Download mirror (default go.dev/dl); for air-gapped installs and tests. */
  mirror?: string;
  fetch?: typeof fetch;
  /** Reports the version of a `go` on PATH (tests replace it); undefined when there is none. */
  systemGo?: (
    env: NodeJS.ProcessEnv,
  ) => Promise<{ executable: string; version: string } | undefined>;
  env?: () => NodeJS.ProcessEnv;
}

const INDEX_TTL_MS = 60 * 60_000;

const findSystemGo: NonNullable<GoRuntimeOptions["systemGo"]> = (env) =>
  new Promise((resolve) => {
    execFile("go", ["env", "GOROOT", "GOVERSION"], { env, windowsHide: true }, (error, stdout) => {
      const [root, version] = stdout.trim().split(/\r?\n/);
      if (error || !root || !version?.startsWith("go")) return resolve(undefined);
      resolve({ executable: goExecutable(root.trim()), version: version.trim().slice(2) });
    });
  });

/**
 * Managed Go (10-toolchain, ADR-0038): the newest stable Go that meets the app's go.mod is
 * downloaded from go.dev, checked against go.dev's published SHA-256, and kept under the data
 * dir. Modules and the build cache stay there too; Go never switches toolchains by itself
 * (`GOTOOLCHAIN=local`) and the user's own `go env` settings are left out.
 */
export class GoRuntimeProvider implements RuntimeProvider {
  readonly #opts: GoRuntimeOptions;
  readonly #installs = new Map<string, Promise<string>>();
  #index: { at: number; releases: GoRelease[] } | undefined;

  constructor(opts: GoRuntimeOptions) {
    this.#opts = opts;
  }

  get #runtimesDir() {
    return path.join(this.#opts.dataDir, "runtimes", "go");
  }

  get #goEnv(): Record<string, string> {
    const cache = path.join(this.#opts.dataDir, "cache", "go");
    return {
      GOTOOLCHAIN: "local",
      GOENV: "off",
      GOPATH: path.join(cache, "path"),
      GOMODCACHE: path.join(cache, "mod"),
      GOCACHE: path.join(cache, "build"),
      // Module files can be deleted with the rest of the data folder.
      GOFLAGS: "-modcacherw",
    };
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "go") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by Go`);
    }
    const minimum = goParts(runtime.version) ? runtime.version : "1";
    const { root, executable, version, source } = await this.#locate(minimum, opts);
    const goEnv = this.#goEnv;
    const exe = (file: string) => (process.platform === "win32" ? `${file}.exe` : file);

    const resolve = (step: Step): Promise<ResolvedCommand> => {
      const args = [...step.args];
      if (step.command === "go") return Promise.resolve({ command: executable, args });
      if (step.command === "gofmt" && root) {
        return Promise.resolve({ command: exe(path.join(root, "bin", "gofmt")), args });
      }
      // The app's own build (`./.selfhost/bin/app`): a path in the app folder, `.exe` on Windows.
      if (/[\\/]/.test(step.command) && opts.workdir) {
        const base = path.resolve(opts.workdir, step.cwd ?? ".", step.command);
        const command = fs.existsSync(base) ? base : exe(base);
        return Promise.resolve({ command, args });
      }
      return Promise.resolve({ command: step.command, args });
    };

    return {
      name: "go",
      version,
      source,
      pathDirs: [path.dirname(executable), path.join(goEnv.GOPATH ?? "", "bin")],
      env: goEnv,
      resolve,
    };
  }

  async #releases(signal: AbortSignal): Promise<GoRelease[]> {
    if (this.#index && Date.now() - this.#index.at < INDEX_TTL_MS) return this.#index.releases;
    const mirror = (this.#opts.mirror ?? GO_DIST).replace(/\/+$/, "");
    const response = await (this.#opts.fetch ?? globalThis.fetch)(`${mirror}/?mode=json`, {
      signal,
    });
    if (!response.ok)
      throw new Error(`Couldn't get the list of Go releases (HTTP ${response.status})`);
    const releases = (await response.json()) as GoRelease[];
    this.#index = { at: Date.now(), releases };
    return releases;
  }

  async #locate(
    minimum: string,
    opts: RuntimeOptions,
  ): Promise<{ root?: string; executable: string; version: string; source: "managed" | "system" }> {
    const managed = (version: string) => {
      const root = path.join(this.#runtimesDir, version);
      return { root, executable: goExecutable(root), version, source: "managed" as const };
    };
    let reason: string;
    try {
      const pick = pickGoRelease(
        await this.#releases(opts.signal),
        minimum,
        process.platform,
        process.arch,
      );
      if (!pick) throw new Error(`no released Go meets ${minimum} yet`);
      let pending = this.#installs.get(pick.version);
      if (!pending) {
        if (!installedGoVersions(this.#runtimesDir).includes(pick.version)) {
          opts.log(`Getting Go ${pick.version}…`);
        }
        pending = installGo({
          dir: this.#runtimesDir,
          version: pick.version,
          file: pick.file,
          mirror: this.#opts.mirror ?? GO_DIST,
          fetch: this.#opts.fetch ?? globalThis.fetch,
          signal: opts.signal,
          log: opts.log,
        }).finally(() => this.#installs.delete(pick.version));
        this.#installs.set(pick.version, pending);
      }
      await pending;
      return managed(pick.version);
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    // Offline, or go.dev is unreachable: an installed Go that's new enough, then the computer's.
    const installed = installedGoVersions(this.#runtimesDir).find((v) => satisfies(v, minimum));
    if (installed) {
      opts.log(`Using already installed Go ${installed} (${reason})`);
      return managed(installed);
    }
    const system = await (this.#opts.systemGo ?? findSystemGo)({
      ...(this.#opts.env?.() ?? process.env),
      ...this.#goEnv,
    });
    if (system && satisfies(system.version, minimum)) {
      opts.log(
        `Couldn't get Go (${reason}), so using the Go already on this computer (${system.version})`,
      );
      return { executable: system.executable, version: system.version, source: "system" };
    }
    throw new Error(`Go ${minimum} or newer isn't available: ${reason}`);
  }
}
