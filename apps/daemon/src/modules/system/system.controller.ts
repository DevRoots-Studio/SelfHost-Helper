import { createRequire } from "node:module";
import { Controller, Inject } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { API_VERSION, contract } from "@selfhost/contracts";
import { ShutdownRequests } from "../../core/shutdown-requests.js";

const require = createRequire(import.meta.url);
const { version: DAEMON_VERSION } = require("../../../package.json") as { version: string };

@Controller()
export class SystemController {
  constructor(@Inject(ShutdownRequests) private readonly shutdowns: ShutdownRequests) {}

  @Implement(contract.system.hello)
  hello() {
    return implement(contract.system.hello).handler(() => ({
      product: "selfhost-helper" as const,
      daemonVersion: DAEMON_VERSION,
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
