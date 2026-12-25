import type { DaemonClient } from "@selfhost/client-sdk";
import type { CliContext } from "../core/context.js";
import { reportUnreachable, type Output } from "./output.js";

/**
 * `selfhost pair` — show the owner setup code (ADR-0008). Works only over the local pipe, so only
 * someone signed in to this machine as the daemon's user can see it.
 */
export async function pairCommand(
  client: DaemonClient,
  out: Output,
  opts: { json?: boolean } = {},
): Promise<number> {
  try {
    const status = await client.auth.setupStatus();
    if (opts.json) {
      out.log(JSON.stringify(status, null, 2));
      return 0;
    }
    const { ownerClaimed, setupCode } = status;
    if (ownerClaimed || !setupCode) {
      out.log("This daemon already has an owner. Ask them for an invite to join.");
      return 0;
    }
    out.log(`Owner setup code: ${setupCode}`);
    out.log("");
    out.log("Enter it in the SelfHost Helper app to become the owner of this daemon.");
    out.log("It works once, and a new code is issued each time the daemon restarts.");
    return 0;
  } catch (error) {
    return reportUnreachable(error, out);
  }
}

export async function runPairCommand(ctx: CliContext): Promise<number> {
  const client = await ctx.publicClient();
  return pairCommand(client, ctx.out, { json: ctx.globals.json });
}
