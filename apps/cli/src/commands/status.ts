import type { DaemonClient } from "@selfhost/client-sdk";
import { formatApiVersion } from "@selfhost/contracts";
import type { CliContext } from "../core/context.js";
import { reportUnreachable, type Output } from "./output.js";

/** `selfhost status` — returns the process exit code. */
export async function statusCommand(
  client: DaemonClient,
  out: Output,
  opts: { json?: boolean } = {},
): Promise<number> {
  try {
    const hello = await client.system.hello();
    if (opts.json) {
      out.log(JSON.stringify(hello, null, 2));
      return 0;
    }
    out.log(`Daemon:   running`);
    out.log(`Version:  ${hello.daemonVersion}`);
    out.log(`API:      ${formatApiVersion(hello.apiVersion)}`);
    out.log(`Platform: ${hello.platform.os}/${hello.platform.arch}`);
    return 0;
  } catch (error) {
    if (opts.json) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      out.error(
        JSON.stringify({
          running: false,
          error: error instanceof Error ? error.message : String(error),
          ...(code ? { code } : {}),
        }),
      );
      return code === "ENOENT" || code === "ECONNREFUSED" ? 3 : 1;
    }
    return reportUnreachable(error, out);
  }
}

export async function runStatusCommand(ctx: CliContext): Promise<number> {
  const client = await ctx.publicClient();
  return statusCommand(client, ctx.out, { json: ctx.globals.json });
}
