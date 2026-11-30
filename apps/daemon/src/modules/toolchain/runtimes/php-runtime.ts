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
import { INSTALL_MARKER } from "./download.js";
import {
  COMPOSER,
  COMPOSER_DIST,
  STATIC_PHP_BUILDS,
  STATIC_PHP_DIST,
  WINDOWS_PHP_DIST,
  installComposer,
  installPhp,
  phpExecutable,
  phpMinor,
  pickWindowsPhp,
  staticPhpKey,
  type PhpBuild,
} from "./php-install.js";

export interface PhpRuntimeOptions {
  /** `<dataDir>`: PHP goes to `runtimes/php`, Composer to `tools/composer`, its cache to `cache`. */
  dataDir: string;
  /** Mirrors for air-gapped installs and tests. */
  staticDist?: string;
  windowsDist?: string;
  composerDist?: string;
  /** Pinned Linux/macOS builds (tests replace them). */
  builds?: Record<string, Record<string, PhpBuild>>;
  composer?: { version: string; sha256: string };
  platform?: string;
  arch?: string;
  fetch?: typeof fetch;
  /** The `php` on PATH, when there is one (tests replace it). */
  systemPhp?: (
    env: NodeJS.ProcessEnv,
  ) => Promise<{ executable: string; version: string } | undefined>;
  env?: () => NodeJS.ProcessEnv;
}

/** The minor used when a plan asks for none. */
export const DEFAULT_PHP = "8.4";

const findSystemPhp: NonNullable<PhpRuntimeOptions["systemPhp"]> = (env) =>
  new Promise((resolve) => {
    execFile(
      "php",
      ["-r", "echo PHP_VERSION, PHP_EOL, PHP_BINARY;"],
      { env, windowsHide: true, timeout: 10_000 },
      (error, stdout) => {
        const [version, executable] = stdout.trim().split(/\r?\n/);
        if (error || !version || !executable) return resolve(undefined);
        resolve({ executable: executable.trim(), version: version.trim() });
      },
    );
  });

const INDEX_TTL_MS = 60 * 60_000;

/**
 * Managed PHP (10-toolchain, ADR-0044): a static PHP build (Linux, macOS) or the PHP project's
 * own Windows build of the minor a plan asks for, verified and kept under the data dir, with a
 * pinned Composer. Packages go to the app's `vendor`; the user's own php.ini and Composer
 * settings are left out.
 */
export class PhpRuntimeProvider implements RuntimeProvider {
  readonly #opts: PhpRuntimeOptions;
  readonly #installs = new Map<string, Promise<string>>();
  #composer: Promise<string> | undefined;
  #index: { at: number; releases: unknown } | undefined;

  constructor(opts: PhpRuntimeOptions) {
    this.#opts = opts;
  }

  get #platform() {
    return this.#opts.platform ?? process.platform;
  }

  get #dir() {
    return path.join(this.#opts.dataDir, "runtimes", "php");
  }

  #env(): Record<string, string> {
    const cache = path.join(this.#opts.dataDir, "cache", "composer");
    return {
      COMPOSER_HOME: path.join(cache, "home"),
      COMPOSER_CACHE_DIR: path.join(cache, "files"),
      COMPOSER_NO_INTERACTION: "1",
      COMPOSER_ALLOW_SUPERUSER: "1",
      COMPOSER_NO_AUDIT: "1",
      // Only the managed build's own settings: no system php.ini or conf.d scan.
      PHPRC: "",
      PHP_INI_SCAN_DIR: "",
      // The built-in server (php -S, artisan serve) answers several requests at once; it can't
      // fork on Windows.
      ...(this.#platform !== "win32" && { PHP_CLI_SERVER_WORKERS: "4" }),
    };
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "php") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by PHP`);
    }
    const found = await this.#locate(runtime.version, runtime.flexible === true, opts);
    const composer = await this.#ensureComposer(opts);
    const php = found.executable;
    const resolve = (step: Step): Promise<ResolvedCommand> => {
      const args = [...step.args];
      switch (step.command) {
        case "php":
          return Promise.resolve({ command: php, args });
        case "composer":
          return Promise.resolve({ command: php, args: [composer, ...args] });
        default:
          return Promise.resolve({ command: step.command, args });
      }
    };
    return {
      name: "php",
      version: found.version,
      source: found.source,
      pathDirs: [
        path.dirname(php),
        path.dirname(composer),
        ...(opts.workdir ? [path.join(opts.workdir, "vendor", "bin")] : []),
      ],
      env: this.#env(),
      resolve,
    };
  }

  #ensureComposer(opts: RuntimeOptions): Promise<string> {
    const pinned = this.#opts.composer ?? COMPOSER;
    this.#composer ??= installComposer({
      dir: path.join(this.#opts.dataDir, "tools", "composer"),
      version: pinned.version,
      sha256: pinned.sha256,
      dist: this.#opts.composerDist ?? COMPOSER_DIST,
      fetch: this.#opts.fetch ?? globalThis.fetch,
      signal: opts.signal,
      log: opts.log,
    }).catch((error: unknown) => {
      this.#composer = undefined;
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Couldn't get Composer, which installs PHP packages: ${reason}`, {
        cause: error,
      });
    });
    return this.#composer;
  }

  /** Installed builds of `minor`, newest first. */
  #installed(minor: string): string[] {
    let names: string[];
    try {
      names = fs.readdirSync(this.#dir);
    } catch {
      return [];
    }
    const parts = (v: string) => v.split(".").map(Number);
    return names
      .filter(
        (n) => phpMinor(n) === minor && fs.existsSync(path.join(this.#dir, n, INSTALL_MARKER)),
      )
      .sort((a, b) => {
        const [pa, pb] = [parts(a), parts(b)];
        return (pb[2] ?? 0) - (pa[2] ?? 0);
      });
  }

  /** The build for `minor` here, and where to download it. */
  async #build(
    minor: string,
    signal: AbortSignal,
  ): Promise<{ build: PhpBuild; url: string } | undefined> {
    if (this.#platform === "win32") {
      if ((this.#opts.arch ?? process.arch) !== "x64") {
        throw new Error("PHP on Windows is only offered for x64");
      }
      const dist = (this.#opts.windowsDist ?? WINDOWS_PHP_DIST).replace(/\/+$/, "");
      if (!this.#index || Date.now() - this.#index.at > INDEX_TTL_MS) {
        const response = await (this.#opts.fetch ?? globalThis.fetch)(`${dist}/releases.json`, {
          signal,
        });
        if (!response.ok)
          throw new Error(`PHP's Windows releases aren't reachable (HTTP ${response.status})`);
        this.#index = { at: Date.now(), releases: await response.json() };
      }
      const build = pickWindowsPhp(this.#index.releases, minor);
      return build && { build, url: `${dist}/${build.file}` };
    }
    const key = staticPhpKey(this.#platform, this.#opts.arch ?? process.arch);
    if (!key)
      throw new Error(
        `PHP apps aren't supported on ${this.#platform} ${this.#opts.arch ?? process.arch} yet`,
      );
    const build = (this.#opts.builds ?? STATIC_PHP_BUILDS)[minor]?.[key];
    const dist = (this.#opts.staticDist ?? STATIC_PHP_DIST).replace(/\/+$/, "");
    return build && { build, url: `${dist}/${build.file}` };
  }

  async #locate(
    version: string,
    flexible: boolean,
    opts: RuntimeOptions,
  ): Promise<{ executable: string; version: string; source: "managed" | "system" }> {
    const wanted = phpMinor(version) ?? DEFAULT_PHP;
    const minors = flexible && wanted !== DEFAULT_PHP ? [wanted, DEFAULT_PHP] : [wanted];
    let reason = `no managed build of PHP ${wanted}`;
    for (const minor of minors) {
      try {
        const found = await this.#build(minor, opts.signal);
        if (!found) continue;
        const home = await this.#install(found.build, found.url, opts);
        return {
          executable: phpExecutable(home, this.#platform),
          version: found.build.version,
          source: "managed",
        };
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error);
        // Offline: an installed build of that minor still does.
        const installed = this.#installed(minor)[0];
        if (installed) {
          opts.log(`Using the already installed PHP ${installed} (${reason})`);
          return {
            executable: phpExecutable(path.join(this.#dir, installed), this.#platform),
            version: installed,
            source: "managed",
          };
        }
      }
    }
    const system = await (this.#opts.systemPhp ?? findSystemPhp)(this.#opts.env?.() ?? process.env);
    if (system && (flexible || phpMinor(system.version) === wanted)) {
      opts.log(`Using the PHP ${system.version} already on this computer (${reason})`);
      return { ...system, source: "system" };
    }
    throw new Error(
      `PHP ${wanted} isn't available: ${reason}. Run the app in Docker, or install PHP ${wanted} on this computer.`,
    );
  }

  #install(build: PhpBuild, url: string, opts: RuntimeOptions): Promise<string> {
    let pending = this.#installs.get(build.version);
    if (!pending) {
      pending = installPhp({
        dir: this.#dir,
        build,
        url,
        platform: this.#platform,
        fetch: this.#opts.fetch ?? globalThis.fetch,
        signal: opts.signal,
        log: opts.log,
      }).finally(() => this.#installs.delete(build.version));
      this.#installs.set(build.version, pending);
    }
    return pending;
  }
}
