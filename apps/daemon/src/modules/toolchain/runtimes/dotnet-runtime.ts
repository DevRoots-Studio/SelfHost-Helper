import path from "node:path";
import type { PlanRuntime, Step } from "@selfhost/domain";
import type {
  ResolvedCommand,
  RuntimeEnvironment,
  RuntimeOptions,
  RuntimeProvider,
} from "@selfhost/plugin-sdk";
import {
  DOTNET_METADATA,
  channelOf,
  dotnetExecutable,
  dotnetRid,
  installSdk,
  installedSdks,
  pickSdk,
  releasesUrl,
} from "./dotnet-install.js";

export interface DotnetRuntimeOptions {
  /** `<dataDir>`: SDKs go to `runtimes/dotnet`, NuGet packages and the CLI's home to `cache`. */
  dataDir: string;
  /** Release metadata (default builds.dotnet.microsoft.com); for air-gapped installs and tests. */
  metadata?: string;
  fetch?: typeof fetch;
}

/** The channel used when a plan asks for no version. */
const DEFAULT_CHANNEL = "10.0";

/**
 * Managed .NET (10-toolchain, ADR-0041): the SDK a plan asks for (a channel's newest, or the
 * version global.json pins) is downloaded from Microsoft's release metadata, checked against its
 * SHA-512, and kept under the data dir with NuGet's packages. No build servers outlive a build,
 * and nothing is read from or written to the user's own .NET setup.
 */
export class DotnetRuntimeProvider implements RuntimeProvider {
  readonly #opts: DotnetRuntimeOptions;
  readonly #installs = new Map<string, Promise<string>>();

  constructor(opts: DotnetRuntimeOptions) {
    this.#opts = opts;
  }

  get #dir() {
    return path.join(this.#opts.dataDir, "runtimes", "dotnet");
  }

  #env(home: string): Record<string, string> {
    const cache = path.join(this.#opts.dataDir, "cache");
    return {
      DOTNET_ROOT: home,
      DOTNET_MULTILEVEL_LOOKUP: "0",
      // The CLI's first-run files and tools, and NuGet's packages, stay in the data folder.
      DOTNET_CLI_HOME: path.join(cache, "dotnet"),
      NUGET_PACKAGES: path.join(cache, "nuget", "packages"),
      DOTNET_NOLOGO: "1",
      DOTNET_CLI_TELEMETRY_OPTOUT: "1",
      DOTNET_SKIP_FIRST_TIME_EXPERIENCE: "1",
      DOTNET_GENERATE_ASPNET_CERTIFICATE: "false",
      // An app built for an older .NET runs on the SDK's newer runtime when its own isn't here.
      DOTNET_ROLL_FORWARD: "Major",
      // Builds run once and finish: no MSBuild nodes or compiler servers left behind.
      MSBUILDDISABLENODEREUSE: "1",
      DOTNET_CLI_USE_MSBUILD_SERVER: "0",
      UseSharedCompilation: "false",
    };
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "dotnet") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by .NET`);
    }
    const wanted = channelOf(runtime.version) ? runtime.version : DEFAULT_CHANNEL;
    const { home, version } = await this.#locate(wanted, runtime.flexible === true, opts);
    const dotnet = dotnetExecutable(home);
    const resolve = (step: Step): Promise<ResolvedCommand> =>
      Promise.resolve({
        command: step.command === "dotnet" ? dotnet : step.command,
        args: [...step.args],
      });
    return {
      name: "dotnet",
      version,
      source: "managed",
      pathDirs: [home],
      env: this.#env(home),
      resolve,
    };
  }

  async #locate(
    wanted: string,
    flexible: boolean,
    opts: RuntimeOptions,
  ): Promise<{ home: string; version: string }> {
    const managed = (version: string) => ({ home: path.join(this.#dir, version), version });
    const installed = installedSdks(this.#dir, wanted)[0];
    let reason: string;
    try {
      const fetchFn = this.#opts.fetch ?? globalThis.fetch;
      const channel = channelOf(wanted)!;
      const response = await fetchFn(releasesUrl(this.#opts.metadata ?? DOTNET_METADATA, channel), {
        signal: opts.signal,
      });
      if (!response.ok) throw new Error(`.NET ${channel} isn't offered (HTTP ${response.status})`);
      const sdk = pickSdk(await response.json(), wanted, dotnetRid(process.platform, process.arch));
      if (!sdk) throw new Error(`No .NET SDK ${wanted} for this computer`);
      let pending = this.#installs.get(sdk.version);
      if (!pending) {
        if (installed !== sdk.version) opts.log(`Getting the .NET SDK ${sdk.version}…`);
        pending = installSdk({
          dir: this.#dir,
          sdk,
          fetch: fetchFn,
          signal: opts.signal,
          log: opts.log,
        }).finally(() => this.#installs.delete(sdk.version));
        this.#installs.set(sdk.version, pending);
      }
      await pending;
      return managed(sdk.version);
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    // Offline, or the metadata is unreachable: an installed SDK that fits.
    const fallback = installed ?? (flexible ? installedSdks(this.#dir)[0] : undefined);
    if (fallback) {
      opts.log(`Using the already installed .NET SDK ${fallback} (${reason})`);
      return managed(fallback);
    }
    throw new Error(`The .NET SDK ${wanted} isn't available: ${reason}`);
  }
}
