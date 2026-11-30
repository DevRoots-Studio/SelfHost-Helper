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
  RUSTUP,
  RUSTUP_DIST,
  cargoBin,
  downloadRustupInit,
  isChannel,
  rustTarget,
} from "./rust-install.js";

/** Runs a program and returns what it printed; rejects with its own message when it fails. */
export type RustRunner = (
  file: string,
  args: readonly string[],
  opts: { env: NodeJS.ProcessEnv; signal: AbortSignal },
) => Promise<string>;

export interface RustRuntimeOptions {
  /** `<dataDir>`: rustup and toolchains go to `runtimes/rust`, rustup-init to `tools/rustup`. */
  dataDir: string;
  /** rustup's distribution (default static.rust-lang.org); for air-gapped installs and tests. */
  dist?: string;
  rustup?: { version: string; sha256: Record<string, string> };
  platform?: string;
  arch?: string;
  fetch?: typeof fetch;
  /** Used to run rustup-init, rustup and cargo (tests replace it). */
  run?: RustRunner;
  /** Base environment (PATH, proxies …). */
  env?: () => NodeJS.ProcessEnv;
}

const runProgram: RustRunner = (file, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      { env: opts.env, signal: opts.signal, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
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

/** `rustc 1.91.1 (ed61e7d7e 2026-11-07)` → `1.91.1`. */
export const rustcVersion = (out: string) => /rustc (\d+\.\d+\.\d+\S*)/.exec(out)?.[1];

/**
 * Managed Rust (10-toolchain, ADR-0045): a pinned rustup-init is downloaded and verified, and it
 * installs rustup and the app's toolchain (minimal profile) under the data dir; rustup verifies
 * each toolchain against its signed channel manifest. The registry and git caches stay there
 * too, and the user's own rustup and cargo setup is left alone.
 */
export class RustRuntimeProvider implements RuntimeProvider {
  readonly #opts: RustRuntimeOptions;
  readonly #run: RustRunner;
  #rustup: Promise<string> | undefined;
  readonly #toolchains = new Map<string, Promise<string>>();

  constructor(opts: RustRuntimeOptions) {
    this.#opts = opts;
    this.#run = opts.run ?? runProgram;
  }

  get #platform() {
    return this.#opts.platform ?? process.platform;
  }

  get #homes() {
    const root = path.join(this.#opts.dataDir, "runtimes", "rust");
    return { rustup: path.join(root, "rustup"), cargo: path.join(root, "cargo") };
  }

  #env(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
    return { ...(this.#opts.env?.() ?? process.env), ...this.#rustEnv(), ...extra };
  }

  #rustEnv(): Record<string, string> {
    const homes = this.#homes;
    return {
      RUSTUP_HOME: homes.rustup,
      CARGO_HOME: homes.cargo,
      // Only the toolchain the plan asks for; never another one behind our back.
      RUSTUP_AUTO_INSTALL: "0",
    };
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "rust") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by Rust`);
    }
    const channel = isChannel(runtime.version) ? runtime.version : "stable";
    const exe = (file: string) => (this.#platform === "win32" ? `${file}.exe` : file);
    let managed: { version: string } | undefined;
    let reason = "";
    try {
      const rustup = await this.#ensureRustup(opts);
      managed = { version: await this.#toolchain(rustup, channel, opts) };
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }

    const appBinary = (step: Step): ResolvedCommand | undefined => {
      // The app's own build (`./.selfhost/target/release/app`): `.exe` on Windows.
      if (!/[\\/]/.test(step.command) || !opts.workdir) return undefined;
      const base = path.resolve(opts.workdir, step.cwd ?? ".", step.command);
      return { command: fs.existsSync(base) ? base : exe(base), args: [...step.args] };
    };

    if (managed) {
      const cargoHome = this.#homes.cargo;
      const tool = (name: string) => cargoBin(cargoHome, name, this.#platform);
      return {
        name: "rust",
        version: managed.version,
        source: "managed",
        pathDirs: [path.join(cargoHome, "bin")],
        env: { ...this.#rustEnv(), RUSTUP_TOOLCHAIN: channel },
        resolve: (step) =>
          Promise.resolve(
            ["cargo", "rustc", "rustup", "rustfmt"].includes(step.command)
              ? { command: tool(step.command), args: [...step.args] }
              : (appBinary(step) ?? { command: step.command, args: [...step.args] }),
          ),
      };
    }

    // The computer's own cargo, when rustup couldn't be had (offline, a locked-down machine).
    const system = await this.#run("cargo", ["--version"], {
      env: this.#opts.env?.() ?? process.env,
      signal: opts.signal,
    }).catch(() => undefined);
    const version = system && /cargo (\d+\.\d+\.\d+)/.exec(system)?.[1];
    if (version) {
      opts.log(`Using the Rust ${version} already on this computer (${reason})`);
      return {
        name: "rust",
        version,
        source: "system",
        pathDirs: [],
        env: {},
        resolve: (step) =>
          Promise.resolve(appBinary(step) ?? { command: step.command, args: [...step.args] }),
      };
    }
    throw new Error(
      `Rust ${channel} isn't available: ${reason}. Run the app in Docker, or install Rust (rustup.rs) on this computer.`,
    );
  }

  #ensureRustup(opts: RuntimeOptions): Promise<string> {
    this.#rustup ??= (async () => {
      const rustup = cargoBin(this.#homes.cargo, "rustup", this.#platform);
      if (fs.existsSync(rustup)) return rustup;
      const pinned = this.#opts.rustup ?? RUSTUP;
      const target = rustTarget(this.#platform, this.#opts.arch ?? process.arch);
      const sha256 = pinned.sha256[target];
      if (!sha256) throw new Error(`No rustup for ${target}`);
      const init = await downloadRustupInit({
        dir: path.join(this.#opts.dataDir, "tools", "rustup"),
        version: pinned.version,
        target,
        sha256,
        dist: this.#opts.dist ?? RUSTUP_DIST,
        fetch: this.#opts.fetch ?? globalThis.fetch,
        signal: opts.signal,
        log: opts.log,
      });
      opts.log("Setting up rustup…");
      await this.#run(
        init,
        ["-y", "-q", "--no-modify-path", "--profile", "minimal", "--default-toolchain", "none"],
        { env: this.#env({ RUSTUP_INIT_SKIP_PATH_CHECK: "yes" }), signal: opts.signal },
      );
      if (!fs.existsSync(rustup)) throw new Error("rustup-init didn't install rustup");
      return rustup;
    })().catch((error: unknown) => {
      this.#rustup = undefined;
      throw error;
    });
    return this.#rustup;
  }

  /** Installs `channel` when it isn't yet (no update when it is); returns rustc's version. */
  #toolchain(rustup: string, channel: string, opts: RuntimeOptions): Promise<string> {
    let pending = this.#toolchains.get(channel);
    if (!pending) {
      pending = (async () => {
        const env = this.#env();
        const list = await this.#run(rustup, ["toolchain", "list"], { env, signal: opts.signal });
        const installed = list.split(/\r?\n/).some((l) => l.trim().startsWith(`${channel}-`));
        if (!installed) {
          opts.log(`Getting Rust ${channel}…`);
          await this.#run(
            rustup,
            ["toolchain", "install", channel, "--profile", "minimal", "--no-self-update"],
            { env, signal: opts.signal },
          );
        }
        const out = await this.#run(rustup, ["run", channel, "rustc", "--version"], {
          env,
          signal: opts.signal,
        });
        const version = rustcVersion(out);
        if (!version) throw new Error(`rustc didn't say its version (${out.trim()})`);
        return version;
      })().finally(() => this.#toolchains.delete(channel));
      this.#toolchains.set(channel, pending);
    }
    return pending;
  }
}
