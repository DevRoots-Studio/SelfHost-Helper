/** What each command of the engine's own takes, besides help. */
const OPTIONS = {
  install: [],
  uninstall: [],
  update: ["--check"],
  start: [],
  stop: [],
} as const satisfies Record<string, readonly string[]>;

const isHelp = (arg: string) => arg === "--help" || arg === "-h";

/**
 * What to do with the words after one of the engine's own commands, before it runs: these change
 * the computer, so a question ("install --help") or a typo ("uninstall --dry-run") must not.
 */
export function checkArgs(
  command: string | undefined,
  args: readonly string[],
): { do: "run" } | { do: "help" } | { do: "refuse"; message: string } {
  // `serve` is started by login items and services people may have edited: it only answers help.
  if (command === "serve") return { do: args.some(isHelp) ? "help" : "run" };
  if (command === undefined || !Object.hasOwn(OPTIONS, command)) return { do: "run" };
  if (args.some(isHelp)) return { do: "help" };
  const known: readonly string[] = OPTIONS[command as keyof typeof OPTIONS];
  const unknown = args.find((arg) => !known.includes(arg));
  return unknown === undefined
    ? { do: "run" }
    : {
        do: "refuse",
        message: `"selfhost ${command}" doesn't take "${unknown}". Nothing was done. Run "selfhost ${command} --help".`,
      };
}
