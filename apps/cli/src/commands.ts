import type { DaemonClient } from "@selfhost/client-sdk";
import { formatApiVersion } from "@selfhost/contracts";

export interface Output {
  log(line: string): void;
  error(line: string): void;
}

export const HELP = `selfhost — SelfHost Helper command-line tool

Usage:
  selfhost <command> [options]

Commands:
  status        Show whether the local daemon is running and its version
  pair          Show the one-time owner setup code of the local daemon

Options:
  -h, --help     Show this help
  -v, --version  Show the CLI version
      --pipe     Path of the daemon pipe/socket (defaults to this user's local daemon)
`;

/** Exit code for errors talking to the local daemon (3 = not running). */
function reportUnreachable(error: unknown, out: Output): number {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT" || code === "ECONNREFUSED") {
    out.error("Daemon:   not running (no local daemon is listening)");
    return 3;
  }
  out.error(`Daemon:   unreachable (${error instanceof Error ? error.message : String(error)})`);
  return 1;
}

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

/**
 * `selfhost pair` — show the owner setup code (ADR-0008). Works only over the local pipe, so only
 * someone signed in to this machine as the daemon's user can see it.
 */
export async function pairCommand(client: DaemonClient, out: Output): Promise<number> {
  try {
    const { ownerClaimed, setupCode } = await client.auth.setupStatus();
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
