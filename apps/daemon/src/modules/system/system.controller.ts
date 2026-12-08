import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { API_VERSION, contract } from "@selfhost/contracts";
import { DAEMON_CONFIG, type DaemonConfig } from "../../core/config.js";
import { ShutdownRequests } from "../../core/shutdown-requests.js";
import { engineVersion } from "../../core/version.js";

@Controller()
export class SystemController {
  readonly #version: string;

  constructor(
    @Inject(ShutdownRequests) private readonly shutdowns: ShutdownRequests,
    @Inject(DAEMON_CONFIG) config: DaemonConfig,
  ) {
    this.#version = engineVersion(config);
  }

  @Implement(contract.system.hello)
  hello() {
    return implement(contract.system.hello).handler(() => ({
      product: "selfhost-helper" as const,
      daemonVersion: this.#version,
      apiVersion: { ...API_VERSION },
      minApiMajor: API_VERSION.major,
      platform: { os: process.platform, arch: process.arch },
      capabilities: [],
    }));
  }

  @Implement(contract.system.shutdown)
  shutdown() {
    return implement(contract.system.shutdown).handler(() => {
      // After the answer is on its way: closing the app closes every connection.
      setTimeout(() => this.shutdowns.request(), 200).unref();
      return { stopping: true as const };
    });
  }
}
