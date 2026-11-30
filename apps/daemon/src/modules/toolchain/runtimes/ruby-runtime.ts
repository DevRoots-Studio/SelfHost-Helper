import { execFile } from "node:child_process";
import path from "node:path";
import type { PlanRuntime, Step } from "@selfhost/domain";
import type {
  ResolvedCommand,
  RuntimeEnvironment,
  RuntimeOptions,
  RuntimeProvider,
} from "@selfhost/plugin-sdk";
import {
  RUBY_BUILDS,
  RUBY_DIST,
  installRuby,
  pickRubyBuild,
  rubyExecutable,
  rubyMinor,
  type RubyBuild,
} from "./ruby-install.js";

export interface RubyRuntimeOptions {
  /** `<dataDir>`: Ruby goes to `runtimes/ruby`, gems Bundler itself needs to `cache/ruby`. */
  dataDir: string;
  /** Download mirror with GitHub's paths (default github.com); for air-gapped installs and tests. */
  mirror?: string;
  /** Pinned builds (tests replace them). */
  builds?: Record<string, Record<string, RubyBuild>>;
  fetch?: typeof fetch;
  /** The `ruby` on PATH, when there is one (tests replace it). */
  systemRuby?: (
    env: NodeJS.ProcessEnv,
  ) => Promise<{ executable: string; version: string } | undefined>;
  env?: () => NodeJS.ProcessEnv;
}

/** The minor version used when a plan asks for none. */
export const DEFAULT_RUBY = "3.4";

const findSystemRuby: NonNullable<RubyRuntimeOptions["systemRuby"]> = (env) =>
  new Promise((resolve) => {
    execFile(
      "ruby",
      ["-e", "print RUBY_VERSION, '\\n', RbConfig.ruby"],
      { env, windowsHide: true, timeout: 10_000 },
      (error, stdout) => {
        const [version, executable] = stdout.trim().split(/\r?\n/);
        if (error || !version || !executable) return resolve(undefined);
        resolve({ executable: executable.trim(), version: version.trim() });
      },
    );
  });

/**
 * Managed Ruby (10-toolchain, ADR-0043): a pinned build of the Ruby minor a plan asks for is
 * downloaded, checked against its SHA-256 and kept under the data dir. Gems go to the app's own
 * `vendor/bundle`; the user's own gem and Bundler settings (rbenv, rvm, ~/.bundle) are left out.
 * A Ruby with no managed build is used from the computer when it's the right one.
 */
export class RubyRuntimeProvider implements RuntimeProvider {
  readonly #opts: RubyRuntimeOptions;
  readonly #installs = new Map<string, Promise<string>>();

  constructor(opts: RubyRuntimeOptions) {
    this.#opts = opts;
  }

  get #dir() {
    return path.join(this.#opts.dataDir, "runtimes", "ruby");
  }

  #env(minor: string, workdir: string | undefined): Record<string, string> {
    const cache = path.join(this.#opts.dataDir, "cache", "ruby");
    const gems = path.join(cache, "gems", minor);
    return {
      // Gems outside a bundle (Bundler's own version switch) stay in the data folder.
      GEM_HOME: gems,
      GEM_PATH: gems,
      GEM_SPEC_CACHE: path.join(cache, "specs"),
      // ~/.bundle and ~/.gemrc aren't read; the app's own .bundle/config still is.
      BUNDLE_USER_HOME: path.join(cache, "bundle"),
      GEMRC: path.join(cache, "gemrc"),
      ...(workdir && { BUNDLE_PATH: path.join(workdir, "vendor", "bundle") }),
      BUNDLE_JOBS: "4",
      BUNDLE_SILENCE_ROOT_WARNING: "1",
      // rbenv/rvm settings from the user's shell would point at another Ruby.
      RUBYOPT: "",
      RUBYLIB: "",
      // Rails logs to the console, not only to log/*.log.
      RAILS_LOG_TO_STDOUT: "1",
    };
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "ruby") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by Ruby`);
    }
    const found = await this.#locate(runtime.version, runtime.flexible === true, opts);
    const ruby = found.executable;
    const bin = path.dirname(ruby);
    const minor = rubyMinor(found.version) ?? found.version;
    // `bundle` and `gem` are Ruby scripts (with .bat wrappers on Windows): run them with this Ruby.
    const script = (name: string) => path.join(bin, name);
    const resolve = (step: Step): Promise<ResolvedCommand> => {
      const args = [...step.args];
      switch (step.command) {
        case "ruby":
          return Promise.resolve({ command: ruby, args });
        case "bundle":
        case "bundler":
          return Promise.resolve({ command: ruby, args: [script("bundle"), ...args] });
        case "gem":
          return Promise.resolve({ command: ruby, args: [script("gem"), ...args] });
        default:
          return Promise.resolve({ command: step.command, args });
      }
    };
    return {
      name: "ruby",
      version: found.version,
      source: found.source,
      pathDirs: [bin],
      env: this.#env(minor, opts.workdir),
      resolve,
    };
  }

  async #locate(
    version: string,
    flexible: boolean,
    opts: RuntimeOptions,
  ): Promise<{ executable: string; version: string; source: "managed" | "system" }> {
    const builds = this.#opts.builds ?? RUBY_BUILDS;
    let build = pickRubyBuild(version, process.platform, process.arch, builds);
    if (!build && flexible) {
      build = pickRubyBuild(DEFAULT_RUBY, process.platform, process.arch, builds);
    }
    let reason = `no managed build of Ruby ${rubyMinor(version) ?? version}`;
    if (build) {
      try {
        const home = await this.#install(build, opts);
        if (build.version !== version && version.split(".").length > 2) {
          opts.log(`Using Ruby ${build.version} for ${version} (the closest one available)`);
        }
        return { executable: rubyExecutable(home), version: build.version, source: "managed" };
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
      }
    }
    // Ruby already on the computer, when it's the minor the app asks for.
    const system = await (this.#opts.systemRuby ?? findSystemRuby)(
      this.#opts.env?.() ?? process.env,
    );
    if (system && (flexible || rubyMinor(system.version) === rubyMinor(version))) {
      opts.log(`Using the Ruby ${system.version} already on this computer (${reason})`);
      return { ...system, source: "system" };
    }
    throw new Error(
      `Ruby ${version} isn't available: ${reason}. Run the app in Docker, or install Ruby ${rubyMinor(version) ?? version} on this computer.`,
    );
  }

  #install(build: RubyBuild, opts: RuntimeOptions): Promise<string> {
    let pending = this.#installs.get(build.version);
    if (!pending) {
      pending = installRuby({
        dir: this.#dir,
        build,
        mirror: this.#opts.mirror ?? RUBY_DIST,
        fetch: this.#opts.fetch ?? globalThis.fetch,
        signal: opts.signal,
        log: opts.log,
      }).finally(() => this.#installs.delete(build.version));
      this.#installs.set(build.version, pending);
    }
    return pending;
  }
}
