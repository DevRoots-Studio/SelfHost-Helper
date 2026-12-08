import { parseArgs } from "node:util";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";
import { HELP, pairCommand, statusCommand, toolsCommand, type Output } from "./commands/index.js";

const out: Output = { log: (l) => console.log(l), error: (l) => console.error(l) };

/**
 * The `selfhost` command line: `selfhost` under Node (main.ts), or the single-file engine's
 * `selfhost status|pair|tools`. Resolves with the exit code.
 */
export async function runCli(argv: string[], version: string): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
      pipe: { type: "string" },
      refresh: { type: "boolean" },
    },
  });

  if (values.version) {
    out.log(version);
    return 0;
  }
  const [command] = positionals;
  if (values.help || !command) {
    out.log(HELP);
    return values.help ? 0 : 1;
  }

  switch (command) {
    case "status":
      return statusCommand(createLocalDaemonClient(values.pipe), out);
    case "pair":
      return pairCommand(createLocalDaemonClient(values.pipe), out);
    case "tools":
      return toolsCommand(createLocalDaemonClient(values.pipe), out, {
        refresh: values.refresh ?? false,
      });
    default:
      out.error(`Unknown command "${command}". Run "selfhost --help".`);
      return 1;
  }
}
