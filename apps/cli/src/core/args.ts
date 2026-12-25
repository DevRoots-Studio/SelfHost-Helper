/** Lightweight argument parser for `selfhost` subcommands. */

export interface OptionSpec {
  type: "boolean" | "string";
  short?: string;
  /** Collect repeated occurrences into a string array (string options only). */
  multiple?: boolean;
}

export interface GlobalFlags {
  help: boolean;
  version: boolean;
  json: boolean;
  noColor: boolean;
  workspace?: string;
  pipe?: string;
}

export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/**
 * Extract global flags (`--help`, `--version`, `--json`, `--workspace`/`-w`, `--pipe`,
 * `--no-color`) appearing anywhere before `--`, leaving all remaining arguments intact for the
 * subcommand parser.
 */
export function extractGlobalFlags(argv: readonly string[]): {
  globals: GlobalFlags;
  rest: string[];
} {
  const globals: GlobalFlags = {
    help: false,
    version: false,
    json: false,
    noColor: false,
  };
  const rest: string[] = [];
  let passthrough = false;

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (passthrough) {
      rest.push(token);
      continue;
    }
    if (token === "--") {
      passthrough = true;
      rest.push(token);
      continue;
    }
    if (token === "-h" || token === "--help") {
      globals.help = true;
      continue;
    }
    if (token === "-v" || token === "--version") {
      globals.version = true;
      continue;
    }
    if (token === "--json") {
      globals.json = true;
      continue;
    }
    if (token === "--no-color") {
      globals.noColor = true;
      continue;
    }
    if (token === "-w" || token === "--workspace") {
      const value = argv[++i];
      if (value === undefined) throw new UsageError(`Option "${token}" requires a value.`);
      globals.workspace = value;
      continue;
    }
    if (token.startsWith("--workspace=")) {
      globals.workspace = token.slice("--workspace=".length);
      continue;
    }
    if (token === "--pipe") {
      const value = argv[++i];
      if (value === undefined) throw new UsageError(`Option "--pipe" requires a value.`);
      globals.pipe = value;
      continue;
    }
    if (token.startsWith("--pipe=")) {
      globals.pipe = token.slice("--pipe=".length);
      continue;
    }
    rest.push(token);
  }

  return { globals, rest };
}

export type ParsedOptions<S extends Record<string, OptionSpec>> = {
  [K in keyof S]: S[K]["type"] extends "boolean"
    ? boolean | undefined
    : S[K]["multiple"] extends true
      ? string[]
      : string | undefined;
};

export interface ParsedCommand<S extends Record<string, OptionSpec>> {
  options: ParsedOptions<S>;
  positionals: string[];
  /** Everything passed after `--`. */
  passthrough: string[];
}

/**
 * Parse subcommand flags and positionals against a typed option table.
 * Supports `--opt val`, `--opt=val`, `--no-opt` (for booleans), `-o val`, `-o=val`,
 * repeated `--opt` when `multiple: true`, and `--` passthrough.
 */
export function parseOptions<const S extends Record<string, OptionSpec>>(
  argv: readonly string[],
  spec: S,
  opts: { allowUnknown?: boolean } = {},
): ParsedCommand<S> {
  const shortMap = new Map<string, string>();
  const values: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(spec)) {
    if (def.short) shortMap.set(def.short, name);
    if (def.multiple) values[name] = [];
  }

  const positionals: string[] = [];
  const passthrough: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--") {
      passthrough.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--") && token.length > 2) {
      const eq = token.indexOf("=");
      const rawName = eq === -1 ? token.slice(2) : token.slice(2, eq);
      const inlineValue = eq === -1 ? undefined : token.slice(eq + 1);

      if (rawName.startsWith("no-") && !spec[rawName]) {
        const baseName = rawName.slice(3);
        const def = spec[baseName];
        if (def?.type === "boolean") {
          if (inlineValue !== undefined) {
            throw new UsageError(`Flag "--${rawName}" does not take a value.`);
          }
          values[baseName] = false;
          continue;
        }
      }

      const def = spec[rawName];
      if (!def) {
        if (opts.allowUnknown) {
          positionals.push(token);
          continue;
        }
        throw new UsageError(`Unknown option "--${rawName}".`);
      }

      if (def.type === "boolean") {
        if (inlineValue !== undefined) {
          if (inlineValue === "true") values[rawName] = true;
          else if (inlineValue === "false") values[rawName] = false;
          else throw new UsageError(`Flag "--${rawName}" expects true or false.`);
        } else {
          values[rawName] = true;
        }
      } else {
        const val = inlineValue ?? argv[++i];
        if (val === undefined) throw new UsageError(`Option "--${rawName}" requires a value.`);
        if (def.multiple) (values[rawName] as string[]).push(val);
        else values[rawName] = val;
      }
      continue;
    }

    if (token.startsWith("-") && token.length > 1 && !/^-\d/.test(token)) {
      const eq = token.indexOf("=");
      const flag = eq === -1 ? token.slice(1) : token.slice(1, eq);
      const inlineValue = eq === -1 ? undefined : token.slice(eq + 1);
      const name = shortMap.get(flag);
      if (!name) {
        // Support combined short boolean flags like `-fb`.
        if (
          eq === -1 &&
          flag.length > 1 &&
          [...flag].every((c) => spec[shortMap.get(c) ?? ""]?.type === "boolean")
        ) {
          for (const ch of flag) values[shortMap.get(ch)!] = true;
          continue;
        }
        if (opts.allowUnknown) {
          positionals.push(token);
          continue;
        }
        throw new UsageError(`Unknown option "-${flag}".`);
      }
      const def = spec[name]!;
      if (def.type === "boolean") {
        if (inlineValue !== undefined)
          throw new UsageError(`Flag "-${flag}" does not take a value.`);
        values[name] = true;
      } else {
        const val = inlineValue ?? argv[++i];
        if (val === undefined) throw new UsageError(`Option "-${flag}" requires a value.`);
        if (def.multiple) (values[name] as string[]).push(val);
        else values[name] = val;
      }
      continue;
    }

    positionals.push(token);
  }

  return {
    options: values as ParsedOptions<S>,
    positionals,
    passthrough,
  };
}

/** Parse a positive integer option with bounds validation. */
export function parseIntOption(
  raw: string | undefined,
  name: string,
  bounds: { min?: number; max?: number } = {},
): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^-?\d+$/.test(raw.trim())) throw new UsageError(`Option "${name}" must be an integer.`);
  const n = Number.parseInt(raw.trim(), 10);
  if (bounds.min !== undefined && n < bounds.min) {
    throw new UsageError(`Option "${name}" must be at least ${bounds.min}.`);
  }
  if (bounds.max !== undefined && n > bounds.max) {
    throw new UsageError(`Option "${name}" must be at most ${bounds.max}.`);
  }
  return n;
}

/** Parse a floating-point number option with bounds validation. */
export function parseNumberOption(
  raw: string | undefined,
  name: string,
  bounds: { min?: number; max?: number } = {},
): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) throw new UsageError(`Option "${name}" must be a number.`);
  if (bounds.min !== undefined && n < bounds.min) {
    throw new UsageError(`Option "${name}" must be at least ${bounds.min}.`);
  }
  if (bounds.max !== undefined && n > bounds.max) {
    throw new UsageError(`Option "${name}" must be at most ${bounds.max}.`);
  }
  return n;
}

/** Parse a boolean string (`true`/`false`/`yes`/`no`/`1`/`0`). */
export function parseBoolString(raw: string, name: string): boolean {
  const v = raw.trim().toLowerCase();
  if (v === "true" || v === "yes" || v === "1" || v === "on") return true;
  if (v === "false" || v === "no" || v === "0" || v === "off") return false;
  throw new UsageError(`Option "${name}" must be true or false (got "${raw}").`);
}
