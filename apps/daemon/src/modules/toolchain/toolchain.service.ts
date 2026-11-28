import fs from "node:fs";
import path from "node:path";
import { Logger } from "@nestjs/common";
import type { CapabilityInfo, Toolchain } from "@selfhost/contracts";
import { findExecutable } from "../../core/tools/find-executable.js";
import { runTool, type ToolRunner } from "../../core/tools/tool-runner.js";
import { FEATURES, featureStatus, type FeatureSpec } from "./capabilities/features.js";
import { probeVersion, toolSpecs, type Probed, type ToolSpec } from "./capabilities/tools.js";

export interface ToolchainOptions {
  dataDir: string;
  platform?: NodeJS.Platform;
  run?: ToolRunner;
  find?: (name: string) => string | undefined;
  isFile?: (file: string) => boolean;
  tools?: readonly ToolSpec[];
  features?: readonly FeatureSpec[];
  now?: () => number;
  /** Cheap re-checks so newly installed tools show up (0 = never). */
  recheckMs?: number;
}

/**
 * Knows the host (ADR-0015, 10-toolchain): which tools are installed, signed in and running, and
 * so which features are ready. Checks at startup, on demand, and every few minutes.
 */
export class ToolchainService {
  readonly #log = new Logger("Toolchain");
  readonly #o: Required<ToolchainOptions>;
  #capabilities = new Map<string, CapabilityInfo>();
  #checkedAt: number | null = null;
  #inflight: Promise<void> | undefined;
  #timer: NodeJS.Timeout | undefined;

  constructor(options: ToolchainOptions) {
    const platform = options.platform ?? process.platform;
    this.#o = {
      platform,
      run: runTool,
      find: (name) => findExecutable(name, { platform }),
      isFile: (file) => fs.existsSync(file),
      tools: toolSpecs(platform),
      features: FEATURES,
      now: () => Date.now(),
      recheckMs: 10 * 60_000,
      ...options,
    };
  }

  /** Begin checking in the background; never delays startup. */
  start(): void {
    void this.refresh();
    if (this.#o.recheckMs > 0) {
      this.#timer = setInterval(() => void this.refresh(), this.#o.recheckMs);
      this.#timer.unref();
    }
  }

  stop(): void {
    clearInterval(this.#timer);
  }

  /** The current map, waiting for the first check when none has finished. */
  async get(): Promise<Toolchain> {
    if (this.#checkedAt === null) await this.refresh();
    return this.snapshot();
  }

  snapshot(): Toolchain {
    return {
      capabilities: [...this.#capabilities.values()],
      features: this.#o.features.map((f) => featureStatus(f, this.#capabilities)),
      checkedAt: this.#checkedAt,
    };
  }

  /** Check every tool again; concurrent calls share one check. */
  async refresh(): Promise<Toolchain> {
    this.#inflight ??= this.#check().finally(() => {
      this.#inflight = undefined;
    });
    await this.#inflight;
    return this.snapshot();
  }

  async #check(): Promise<void> {
    const started = this.#o.now();
    const results = await Promise.all(this.#o.tools.map((spec) => this.#probe(spec)));
    const at = this.#o.now();
    const next = new Map<string, CapabilityInfo>();
    for (const probed of results.flat()) next.set(probed.id, { ...probed, checkedAt: at });
    const changed = [...next.values()].filter((c) => {
      const before = this.#capabilities.get(c.id);
      return !before || before.state !== c.state || before.version !== c.version;
    });
    this.#capabilities = next;
    this.#checkedAt = at;
    if (changed.length) {
      const found = [...next.values()].filter((c) => c.state === "available").map((c) => c.id);
      this.#log.log(
        `Checked tools in ${at - started} ms; available: ${found.join(", ") || "none"}`,
      );
    }
  }

  async #probe(spec: ToolSpec): Promise<Probed[]> {
    const ctx = { run: this.#o.run, platform: this.#o.platform };
    const managed = spec.managed && path.join(this.#o.dataDir, "tools", spec.managed);
    const located: { file: string; source: "system" | "managed" } | undefined =
      managed && this.#o.isFile(managed)
        ? { file: managed, source: "managed" }
        : spec.binaries
            .map((name) => this.#o.find(name))
            .filter((file): file is string => file !== undefined)
            .map((file) => ({ file, source: "system" as const }))[0];
    if (!located) {
      return [
        {
          id: spec.id,
          label: spec.label,
          state: "missing",
          detail: `${spec.label} isn't installed`,
          fixes: [...spec.fixes],
        },
      ];
    }
    const tool = await probeVersion(spec, located.file, located.source, ctx);
    if (tool.state !== "available" || !spec.deep) return [tool];
    try {
      return [tool, ...(await spec.deep(located.file, ctx))];
    } catch (error) {
      this.#log.warn(`Couldn't check ${spec.label} further: ${String(error)}`);
      return [tool];
    }
  }
}
