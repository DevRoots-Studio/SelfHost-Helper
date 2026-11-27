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

Options:
  -h, --help     Show this help
  -v, --version  Show the CLI version
      --pipe     Path of the daemon pipe/socket (defaults to this user's local daemon)
`;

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
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT" || code === "ECONNREFUSED") {
      out.error("Daemon:   not running (no local daemon is listening)");
      return 3;
    }
    out.error(`Daemon:   unreachable (${error instanceof Error ? error.message : String(error)})`);
    return 1;
  }
}
