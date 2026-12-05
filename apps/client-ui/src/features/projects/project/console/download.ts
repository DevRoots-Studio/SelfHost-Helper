export type LogFormat = "text" | "ndjson";
export type LogRange = "hour" | "day" | "all";

const RANGE_MS: Record<Exclude<LogRange, "all">, number> = {
  hour: 3_600_000,
  day: 86_400_000,
};

/** When a range starts (ms since the epoch), or undefined for everything. */
export function rangeStart(range: LogRange, now: number): number | undefined {
  return range === "all" ? undefined : now - RANGE_MS[range];
}

interface Page {
  text: string;
  cursor: string;
  done: boolean;
}

/**
 * Pull the logs a page at a time (the engine reads and masks them; nothing is held there) into a
 * Blob. Pages stay as strings the browser can keep out of the JS heap once wrapped.
 */
export async function collectLogs(
  fetchPage: (cursor: string | undefined) => Promise<Page>,
): Promise<Blob> {
  const parts: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await fetchPage(cursor);
    if (page.text) parts.push(page.text);
    if (page.done || page.cursor === cursor) break;
    cursor = page.cursor;
  }
  return new Blob(parts, { type: "text/plain;charset=utf-8" });
}

/** A file name like `my-app-logs-2026-11-30-1415.log`. */
export function logFileName(app: string, format: LogFormat, now: Date): string {
  const slug =
    app
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "app";
  const stamp = now.toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  return `${slug}-logs-${stamp}.${format === "ndjson" ? "ndjson" : "log"}`;
}

/** Hand a file to the person the way a browser does; the renderer needs no file access for it. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // After the download has started.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
