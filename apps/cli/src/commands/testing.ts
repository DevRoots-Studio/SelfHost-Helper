import type { Output } from "./output.js";

/** Test helper: an Output that records every line. */
export function capture(): Output & { lines: string[] } {
  const lines: string[] = [];
  return { lines, log: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
}
