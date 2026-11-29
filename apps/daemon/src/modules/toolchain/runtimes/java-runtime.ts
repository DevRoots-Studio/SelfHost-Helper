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
  gradleLaunch,
  installBuildTool,
  mavenLaunch,
  parseBuildTool,
  type BuildTool,
} from "./java-build-tools.js";
import {
  ADOPTIUM_API,
  installJdk,
  installedJdks,
  javaExecutable,
  javaHomeIn,
  parseTemurinAssets,
  temurinUrl,
} from "./java-install.js";

export interface JavaRuntimeOptions {
  /** `<dataDir>`: JDKs go to `runtimes/java`, Maven/Gradle to `tools`, caches to `cache`. */
  dataDir: string;
  /** Adoptium API (default api.adoptium.net); for air-gapped installs and tests. */
  api?: string;
  mavenMirror?: string;
  gradleMirror?: string;
  fetch?: typeof fetch;
  /** The `java` on PATH (tests replace it); undefined when there is none. */
  systemJava?: () => Promise<{ home: string; feature: string } | undefined>;
}

interface Jdk {
  home: string;
  /** `21.0.5+11`, or the feature release for a system JDK. */
  version: string;
  source: "managed" | "system";
}

const findSystemJava: NonNullable<JavaRuntimeOptions["systemJava"]> = () =>
  new Promise((resolve) => {
    execFile(
      "java",
      ["-XshowSettings:properties", "-version"],
      { windowsHide: true },
      (error, stdout, stderr) => {
        const text = `${stdout}${stderr}`;
        const home = /^\s*java\.home = (.+)$/m.exec(text)?.[1]?.trim();
        const spec = /^\s*java\.specification\.version = (.+)$/m.exec(text)?.[1]?.trim();
        const feature = spec?.replace(/^1\./, "");
        resolve(!error && home && feature ? { home, feature } : undefined);
      },
    );
  });

const MAVEN_COMMANDS = new Set(["mvn", "./mvnw", "mvnw"]);
const GRADLE_COMMANDS = new Set(["gradle", "./gradlew", "gradlew"]);

/**
 * Managed Java (10-toolchain, ADR-0040): an Eclipse Temurin JDK of the feature release the app
 * asks for, and the Maven or Gradle version its wrapper names, all downloaded from official
 * sources, verified, and kept under the data dir. Maven and Gradle are started with `java`
 * directly (never the wrapper scripts, which are `.cmd` files on Windows).
 */
export class JavaRuntimeProvider implements RuntimeProvider {
  readonly #opts: JavaRuntimeOptions;
  readonly #jdks = new Map<string, Promise<Jdk>>();
  readonly #tools = new Map<string, Promise<string>>();

  constructor(opts: JavaRuntimeOptions) {
    this.#opts = opts;
  }

  get #fetch() {
    return this.#opts.fetch ?? globalThis.fetch;
  }

  get #cache() {
    return path.join(this.#opts.dataDir, "cache");
  }

  async ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { packageManager?: string; workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (runtime?.name !== "java") {
      throw new Error(`The ${runtime?.name ?? "system"} runtime isn't handled by Java`);
    }
    const feature = /^(?:1\.)?(\d+)/.exec(runtime.version)?.[1] ?? runtime.version;
    const jdk = await this.#jdk(feature, runtime.flexible === true, opts);
    const tool = parseBuildTool(opts.packageManager);
    const toolHome = tool ? await this.#tool(tool.tool, tool.version, jdk.home, opts) : undefined;
    const java = javaExecutable(jdk.home);
    const gradleHome = path.join(this.#cache, "gradle");
    // Builds run once and finish: no Gradle daemon left behind after a deployment.
    fs.mkdirSync(gradleHome, { recursive: true });
    const gradleProps = path.join(gradleHome, "gradle.properties");
    if (!fs.existsSync(gradleProps)) fs.writeFileSync(gradleProps, "org.gradle.daemon=false\n");

    const needs = (wanted: BuildTool, command: string): string => {
      if (tool?.tool !== wanted || !toolHome) {
        throw new Error(
          `This app isn't built with ${wanted === "maven" ? "Maven" : "Gradle"} (${command})`,
        );
      }
      return toolHome;
    };
    const resolve = (step: Step): Promise<ResolvedCommand> => {
      const args = [...step.args];
      try {
        if (step.command === "java") return Promise.resolve({ command: java, args });
        if (step.command === "javac" || step.command === "jar") {
          return Promise.resolve({
            command: path.join(
              path.dirname(java),
              path.basename(java).replace("java", step.command),
            ),
            args,
          });
        }
        if (MAVEN_COMMANDS.has(step.command)) {
          const workdir = path.resolve(opts.workdir ?? ".", step.cwd ?? ".");
          const launch = mavenLaunch(needs("maven", step.command), {
            workdir,
            repository: path.join(this.#cache, "maven", "repository"),
          });
          return Promise.resolve({ command: java, args: [...launch, ...args] });
        }
        if (GRADLE_COMMANDS.has(step.command)) {
          return Promise.resolve({
            command: java,
            args: [...gradleLaunch(needs("gradle", step.command)), ...args],
          });
        }
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      return Promise.resolve({ command: step.command, args });
    };

    return {
      name: "java",
      version: jdk.version,
      source: jdk.source,
      // The console's shell finds `mvn`/`gradle` (their scripts use JAVA_HOME) and `java`.
      pathDirs: [path.dirname(java), ...(toolHome ? [path.join(toolHome, "bin")] : [])],
      env: { JAVA_HOME: jdk.home, GRADLE_USER_HOME: gradleHome },
      resolve,
    };
  }

  /** One lookup per feature release at a time, shared by concurrent deployments. */
  #jdk(feature: string, flexible: boolean, opts: RuntimeOptions): Promise<Jdk> {
    const key = `${feature}${flexible ? "~" : ""}`;
    let pending = this.#jdks.get(key);
    if (!pending) {
      pending = this.#locate(feature, flexible, opts).finally(() => this.#jdks.delete(key));
      this.#jdks.set(key, pending);
    }
    return pending;
  }

  async #locate(feature: string, flexible: boolean, opts: RuntimeOptions): Promise<Jdk> {
    const dir = path.join(this.#opts.dataDir, "runtimes", "java");
    const managed = (name: string): Jdk => {
      const root = path.join(dir, name);
      return {
        home: javaHomeIn(root) ?? root,
        version: name.replace(/^jdk-?/, ""),
        source: "managed",
      };
    };
    const installed = installedJdks(dir, feature)[0];
    let reason: string;
    try {
      const response = await this.#fetch(
        temurinUrl(this.#opts.api ?? ADOPTIUM_API, feature, process.platform, process.arch),
        { signal: opts.signal },
      );
      if (!response.ok) throw new Error(`Java ${feature} isn't offered (HTTP ${response.status})`);
      const asset = parseTemurinAssets(await response.json());
      if (!asset) throw new Error(`No Java ${feature} build for this computer`);
      if (installed !== asset.releaseName) opts.log(`Getting Java ${feature}…`);
      await installJdk({ dir, asset, fetch: this.#fetch, signal: opts.signal, log: opts.log });
      return managed(asset.releaseName);
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    // Offline, or the API is unreachable: an installed JDK of that release, then the computer's.
    const fallback = installed ?? (flexible ? installedJdks(dir)[0] : undefined);
    if (fallback) {
      opts.log(`Using already installed Java ${fallback.replace(/^jdk-?/, "")} (${reason})`);
      return managed(fallback);
    }
    const system = await (this.#opts.systemJava ?? findSystemJava)();
    if (system && (flexible || system.feature === feature)) {
      opts.log(`Couldn't get Java ${feature} (${reason}), so using the Java on this computer`);
      return { home: system.home, version: system.feature, source: "system" };
    }
    throw new Error(`Java ${feature} isn't available: ${reason}`);
  }

  #tool(tool: BuildTool, version: string, javaHome: string, opts: RuntimeOptions): Promise<string> {
    const key = `${tool}@${version}`;
    let pending = this.#tools.get(key);
    if (!pending) {
      pending = installBuildTool({
        dir: path.join(this.#opts.dataDir, "tools"),
        tool,
        version,
        javaHome,
        repository: path.join(this.#cache, "maven", "repository"),
        ...((tool === "maven" ? this.#opts.mavenMirror : this.#opts.gradleMirror) && {
          mirror: tool === "maven" ? this.#opts.mavenMirror : this.#opts.gradleMirror,
        }),
        fetch: this.#fetch,
        signal: opts.signal,
        log: opts.log,
      })
        .catch((error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error);
          throw new Error(
            `Couldn't get ${tool === "maven" ? "Maven" : "Gradle"} ${version}: ${reason}`,
            {
              cause: error,
            },
          );
        })
        .finally(() => this.#tools.delete(key));
      this.#tools.set(key, pending);
    }
    return pending;
  }
}
