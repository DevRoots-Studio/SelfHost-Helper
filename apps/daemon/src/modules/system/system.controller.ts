import { createRequire } from "node:module";
import { Controller } from "@nestjs/common";
import { Implement, implement } from "@orpc/nest";
import { API_VERSION, contract } from "@selfhost/contracts";

const require = createRequire(import.meta.url);
const { version: DAEMON_VERSION } = require("../../../package.json") as { version: string };

@Controller()
export class SystemController {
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
}
