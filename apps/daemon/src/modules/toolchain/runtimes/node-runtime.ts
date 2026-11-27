import path from "node:path";
import type { PlanRuntime, Step } from "@selfhost/domain";
import { definedEnv } from "@selfhost/driver-native";
import type {
  ResolvedCommand,
  RuntimeEnvironment,
  RuntimeOptions,
  RuntimeProvider,
} from "@selfhost/plugin-sdk";
import { installNode, installedNodeVersions, nodeLayout } from "./node-install.js";
import {
  NODE_DIST,
  nodeArchive,
  pickNodeRelease,
  isSupportedLts,
  versionMatches,
  type NodeReleaseEntry,
} from "./node-releases.js";
import { ensurePackageManager, type ManagedPackageManager } from "./package-managers.js";

export interface NodeRuntimeOptions {
  /** `<dataDir>`: runtimes go to `runtimes/node`, package managers to `tools`. */
  dataDir: string;
  /** Distribution mirror (default nodejs.org); for air-gapped installs and tests. */
  mirror?: string;
  fetch?: typeof fetch;
  /** Used when the download is impossible and the daemon's own Node fits the request. */
  systemNode?: { executable: string; version: string };
}

const INDEX_TTL_MS = 60 * 60_000;

/**
 * Managed Node runtimes (10-toolchain): the version a plan asks for is downloaded from the
 * official distribution, verified, and kept under the data dir; npm/pnpm/yarn are resolved to
 * scripts run by that node, so nothing depends on (or changes) the user's PATH.
 */
export class NodeRuntimeProvider implements RuntimeProvider {
  readonly #opts: Required<Omit<NodeRuntimeOptions, "systemNode">> &
    Pick<NodeRuntimeOptions, "systemNode">;
  readonly #installs = new Map<string, Promise<string>>();
  readonly #tools = new Map<string, Promise<string>>();
  #index: { at: number; releases: NodeReleaseEntry[] } | undefined;

  constructor(opts: NodeRuntimeOptions) {
    this.#opts = {
      mirror: NODE_DIST,
      fetch: globalThis.fetch,
      ...opts,
    };
  }

  get #runtimesDir() {
    return path.join(this.#opts.dataDir, "runtimes", "node");
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { packageManager?: string },
  ): Promise<RuntimeEnvironment> {
    if (!runtime) return pathOnlyRuntime();
    if (runtime.name !== "node") throw new Error(`The ${runtime.name} runtime isn't supported yet`);

    const { version, root, source } = await this.#locate(
      runtime.version,
      runtime.flexible === true,
      opts,
    );
    const layout = root ? nodeLayout(root) : undefined;
    const node = layout?.node ?? this.#opts.systemNode?.executable ?? process.execPath;
    const npmCli = layout?.npmCli;
    const pinned = parsePackageManager(opts.packageManager);

    const resolve = async (step: Step, o: RuntimeOptions): Promise<ResolvedCommand> => {
      const args = [...step.args];
      switch (step.command) {
        case "node":
          return { command: node, args };
        case "npm":
        case "npx":
          if (!layout) return { command: step.command, args };
          return {
            command: node,
            args: [step.command === "npm" ? layout.npmCli : layout.npxCli, ...args],
          };
        case "pnpm":
        case "yarn": {
          if (!npmCli) throw new Error(`${step.command} needs a managed Node runtime`);
          const name = step.command;
          const script = await this.#packageManager(
            name,
            pinned?.name === name ? pinned.version : undefined,
            {
              node,
              npmCli,
              ...o,
            },
          );
          return { command: node, args: [script, ...args] };
        }
        case "bun":
          throw new Error("Bun isn't supported yet. Switch the app to npm or pnpm to run it here.");
        default:
          return { command: step.command, args };
      }
    };

    return {
      name: "node",
      version,
      source,
      pathDirs: [path.dirname(node)],
      resolve,
    };
  }

  /** Find or install a Node matching `spec`, falling back to what's available offline. */
  async #locate(
    spec: string,
    flexible: boolean,
    opts: RuntimeOptions,
  ): Promise<{ version: string; root?: string; source: "managed" | "system" }> {
    let version: string | undefined;
    let lookupError: unknown;
    try {
      version = await this.#resolveVersion(spec, opts.signal);
    } catch (error) {
      lookupError = error;
    }
    if (version) {
      try {
        return { version, root: await this.#install(version, opts), source: "managed" };
      } catch (error) {
        lookupError = error;
      }
    }
    // Offline (or the download failed): an installed match, then the daemon's own Node.
    // An app that doesn't ask for a version takes any supported LTS rather than failing.
    const fits = (v: string) => versionMatches(v, spec) || (flexible && isSupportedLts(v));
    const installed = installedNodeVersions(this.#runtimesDir).find(fits);
    if (installed) {
      opts.log(`Using already installed Node ${installed} (couldn't check for a newer one)`);
      return {
        version: installed,
        root: path.join(this.#runtimesDir, installed),
        source: "managed",
      };
    }
    const system = this.#opts.systemNode;
    if (system && fits(system.version)) {
      opts.log(`Couldn't get Node ${spec}, so using the Node already on this computer`);
      return { version: system.version, source: "system" };
    }
    const reason = lookupError instanceof Error ? lookupError.message : "not found";
    throw new Error(`Node ${spec} isn't available: ${reason}`, { cause: lookupError });
  }

  async #resolveVersion(spec: string, signal: AbortSignal): Promise<string> {
    if (/^\d+\.\d+\.\d+$/.test(spec)) return spec;
    if (!this.#index || Date.now() - this.#index.at > INDEX_TTL_MS) {
      const res = await this.#opts.fetch(`${this.#opts.mirror}/index.json`, { signal });
      if (!res.ok) throw new Error(`Couldn't list Node releases (HTTP ${res.status})`);
      this.#index = { at: Date.now(), releases: (await res.json()) as NodeReleaseEntry[] };
    }
    const { filesKey } = nodeArchive("0.0.0", process.platform, process.arch);
    const version = pickNodeRelease(this.#index.releases, spec, filesKey);
    if (!version) throw new Error(`There's no Node ${spec} release for this computer`);
    return version;
  }

  /** One install per version at a time, shared by concurrent deployments. */
  #install(version: string, opts: RuntimeOptions): Promise<string> {
    let pending = this.#installs.get(version);
    if (!pending) {
      pending = installNode({
        version,
        dir: this.#runtimesDir,
        mirror: this.#opts.mirror,
        fetch: this.#opts.fetch,
        signal: opts.signal,
        log: opts.log,
      }).finally(() => this.#installs.delete(version));
      this.#installs.set(version, pending);
    }
    return pending;
  }

  #packageManager(
    name: ManagedPackageManager,
    version: string | undefined,
    o: RuntimeOptions & { node: string; npmCli: string },
  ): Promise<string> {
    const key = `${name}@${version ?? "latest"}`;
    let pending = this.#tools.get(key);
    if (!pending) {
      pending = ensurePackageManager({
        name,
        version,
        toolsDir: path.join(this.#opts.dataDir, "tools"),
        node: o.node,
        npmCli: o.npmCli,
        env: definedEnv(process.env),
        signal: o.signal,
        log: o.log,
      }).finally(() => this.#tools.delete(key));
      this.#tools.set(key, pending);
    }
    return pending;
  }
}

function parsePackageManager(value: string | undefined) {
  const match = value ? /^(pnpm|yarn|npm|bun)(?:@(.+))?$/.exec(value) : null;
  return match ? { name: match[1] ?? "", version: match[2] } : undefined;
}

/** No runtime: commands come from PATH as they are (custom commands). */
function pathOnlyRuntime(): RuntimeEnvironment {
  return {
    name: "system",
    version: "",
    source: "system",
    pathDirs: [],
    resolve: (step) => Promise.resolve({ command: step.command, args: [...step.args] }),
  };
}
