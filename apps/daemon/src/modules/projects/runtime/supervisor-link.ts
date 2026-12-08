import { createRequire } from "node:module";
import path from "node:path";
import {
  connectOrStartSupervisor,
  type SupervisorClient,
  type SupervisorLaunch,
} from "@selfhost/driver-native";
import type { ProcessState } from "@selfhost/supervisor-protocol";
import type { SelfLaunch } from "../../../core/config.js";

const require = createRequire(import.meta.url);

/**
 * How to start the supervisor: the single-file engine runs itself with `supervisor`; under Node,
 * this Node runs the supervisor package's main.js.
 */
export function bundledSupervisor(pipePath: string, self?: SelfLaunch): SupervisorLaunch {
  if (self) return { pipePath, command: self.command, args: [...self.args, "supervisor"] };
  const pkg = require.resolve("@selfhost/supervisor/package.json");
  return {
    pipePath,
    command: process.execPath,
    args: [path.join(path.dirname(pkg), "dist", "main.js")],
  };
}

/**
 * The daemon's connection to selfhost-supervisor (ADR-0013): connects lazily (starting the
 * supervisor if needed), reconnects after it went away, and re-attaches state listeners.
 */
export class SupervisorLink {
  readonly #launch: SupervisorLaunch;
  readonly #listeners = new Set<(state: ProcessState) => void>();
  #client: Promise<SupervisorClient> | undefined;

  constructor(launch: SupervisorLaunch) {
    this.#launch = launch;
  }

  get(): Promise<SupervisorClient> {
    if (this.#client) {
      const current = this.#client;
      // Reconnect if the supervisor went away (crash, manual stop).
      return current.then(
        (client) => (client.isClosed ? this.#connect() : client),
        () => this.#connect(),
      );
    }
    return this.#connect();
  }

  onState(listener: (state: ProcessState) => void): void {
    this.#listeners.add(listener);
  }

  /** Disconnect; the supervisor and its apps keep running (they outlive the daemon). */
  async close(): Promise<void> {
    const client = await this.#client?.catch(() => undefined);
    this.#client = undefined;
    client?.close();
  }

  /** Tests only: stop the supervisor this link started, with its apps. */
  async terminate(): Promise<void> {
    const client = await this.#client?.catch(() => undefined);
    this.#client = undefined;
    client?.close();
    if (client?.supervisorPid) {
      try {
        process.kill(client.supervisorPid);
      } catch {
        // already gone
      }
    }
  }

  #connect(): Promise<SupervisorClient> {
    const pending = connectOrStartSupervisor(this.#launch).then((client) => {
      client.onState((state) => {
        for (const listener of this.#listeners) listener(state);
      });
      return client;
    });
    this.#client = pending;
    pending.catch(() => {
      if (this.#client === pending) this.#client = undefined;
    });
    return pending;
  }
}
