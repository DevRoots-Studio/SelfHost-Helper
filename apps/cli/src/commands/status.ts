import type { DaemonClient } from "@selfhost/client-sdk";
import { formatApiVersion } from "@selfhost/contracts";
import { reportUnreachable, type Output } from "./output.js";

/** `selfhost status` — returns the process exit code. */
export async function statusCommand(client: DaemonClient, out: Output): Promise<number> {
  try {
    const hello = await client.system.hello();
    out.log(`Daemon:   running`);
    out.log(`Version:  ${hello.daemonVersion}`);
    out.log(`API:      ${formatApiVersion(hello.apiVersion)}`);
    out.log(`Platform: ${hello.platform.os}/${hello.platform.arch}`);
    return 0;
  } catch (error) {
    return reportUnreachable(error, out);
  }
}
