import type { PlanRuntime } from "@selfhost/domain";
import type { RuntimeEnvironment, RuntimeOptions, RuntimeProvider } from "@selfhost/plugin-sdk";

/** No runtime: commands come from PATH as they are (custom commands). */
export function pathOnlyRuntime(): RuntimeEnvironment {
  return {
    name: "system",
    version: "",
    source: "system",
    pathDirs: [],
    resolve: (step) => Promise.resolve({ command: step.command, args: [...step.args] }),
  };
}

/** Hands each plan to the provider for its runtime (node, python …). */
export class Runtimes implements RuntimeProvider {
  readonly #byName: ReadonlyMap<string, RuntimeProvider>;

  constructor(byName: Record<string, RuntimeProvider>) {
    this.#byName = new Map(Object.entries(byName));
  }

  ensure(
    runtime: PlanRuntime | undefined,
    opts: RuntimeOptions & { packageManager?: string; workdir?: string },
  ): Promise<RuntimeEnvironment> {
    if (!runtime) return Promise.resolve(pathOnlyRuntime());
    const provider = this.#byName.get(runtime.name);
    if (!provider) {
      return Promise.reject(new Error(`The ${runtime.name} runtime isn't supported yet`));
    }
    return provider.ensure(runtime, opts);
  }
}
