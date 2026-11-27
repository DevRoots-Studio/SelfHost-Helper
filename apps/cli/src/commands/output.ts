/** Where commands print to (swapped for a capture in tests). */
export interface Output {
  log(line: string): void;
  error(line: string): void;
}

/** Exit code for errors talking to the local daemon (3 = not running). */
export function reportUnreachable(error: unknown, out: Output): number {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT" || code === "ECONNREFUSED") {
    out.error("Daemon:   not running (no local daemon is listening)");
    return 3;
  }
  out.error(`Daemon:   unreachable (${error instanceof Error ? error.message : String(error)})`);
  return 1;
}
