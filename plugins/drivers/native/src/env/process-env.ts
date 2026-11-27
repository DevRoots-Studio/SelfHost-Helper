import path from "node:path";

/**
 * Prepend `dirs` to PATH. Copies of `process.env` lose Windows' case-insensitivity, so any
 * existing `Path`/`PATH` key is folded into one `PATH` rather than ending up with two.
 */
export function withPath(
  env: Readonly<Record<string, string>>,
  dirs: readonly string[],
  delimiter = path.delimiter,
): Record<string, string> {
  const result: Record<string, string> = {};
  let existing = "";
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === "PATH") existing = existing || value;
    else result[key] = value;
  }
  result.PATH = [...dirs, ...existing.split(delimiter)].filter(Boolean).join(delimiter);
  return result;
}

/** Drop undefined values from `process.env`-like objects. */
export function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined),
  );
}
