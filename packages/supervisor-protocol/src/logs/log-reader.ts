import type { LogLine } from "./log-writer.js";
import { listSegments, readSegment } from "./segments.js";

export interface LogPage {
  lines: LogLine[];
  /** Pass back to `readLogsAfter` to get what was written since. */
  cursor: string;
}

const dayOf = (ts: number) => new Date(ts).toISOString().slice(0, 10).replaceAll("-", "");

function parse(text: string): LogLine[] {
  const lines: LogLine[] = [];
  for (const raw of text.split("\n")) {
    if (!raw) continue;
    try {
      lines.push(JSON.parse(raw) as LogLine);
    } catch {
      // A torn line (crash mid-write) is skipped rather than failing the whole read.
    }
  }
  return lines;
}

// Cursors name a segment as if uncompressed, with a byte offset into its uncompressed text, so
// they stay valid when that segment is compressed later (ADR-0028).
const encodeCursor = (segment: string, offset: number) => `${segment}:${offset}`;

function decodeCursor(cursor: string): { segment: string; offset: number } | undefined {
  const match = /^(\d{8}-\d+\.ndjson):(\d+)$/.exec(cursor);
  return match ? { segment: match[1] ?? "", offset: Number(match[2]) } : undefined;
}

/** The last `limit` lines of a service's logs, and a cursor at the end. */
export function tailLogs(dir: string, limit: number): LogPage {
  const files = listSegments(dir);
  const newest = files.at(-1);
  if (!newest) return { lines: [], cursor: "" };
  let lines: LogLine[] = [];
  let size = 0;
  for (let i = files.length - 1; i >= 0 && (lines.length < limit || i === files.length - 1); i--) {
    const bytes = readSegment(dir, files[i] ?? "");
    if (i === files.length - 1) size = bytes?.length ?? 0;
    lines = [...parse(bytes?.toString("utf8") ?? ""), ...lines];
  }
  return { lines: lines.slice(-limit), cursor: encodeCursor(newest, size) };
}

/**
 * Lines written after `cursor` (from `tailLogs` or a previous call), at most `limit`. Only
 * complete lines are returned; a line still being written is picked up next time. An empty
 * cursor starts at the beginning, or at `since` (ms) when given: older segments aren't opened.
 */
export function readLogsAfter(dir: string, cursor: string, limit: number, since?: number): LogPage {
  const files = listSegments(dir);
  const at = decodeCursor(cursor);
  // An unknown cursor (or none) starts from the beginning.
  let index = at ? files.indexOf(at.segment) : 0;
  let offset = at && index !== -1 ? at.offset : 0;
  if (index === -1) index = files.findIndex((f) => !at || f > at.segment);
  if (!at && since !== undefined) {
    // A segment is named for the day of its first line and ends with that day.
    const day = dayOf(since);
    index = files.findIndex((f) => f.slice(0, 8) >= day);
  }
  if (index === -1) return { lines: [], cursor };

  const lines: LogLine[] = [];
  let position = { segment: files[index] ?? "", offset };
  for (; index < files.length && lines.length < limit; index++, offset = 0) {
    const segment = files[index] ?? "";
    const buffer = readSegment(dir, segment) ?? Buffer.alloc(0);
    const end = buffer.lastIndexOf(0x0a) + 1; // only complete lines
    if (end > offset) {
      let consumed = offset;
      for (const raw of buffer.subarray(offset, end).toString("utf8").split("\n")) {
        if (lines.length >= limit) break;
        consumed += Buffer.byteLength(raw) + 1;
        if (!raw) continue;
        try {
          const line = JSON.parse(raw) as LogLine;
          if (since === undefined || line.ts >= since) lines.push(line);
        } catch {
          // skip torn line
        }
      }
      position = { segment, offset: Math.min(consumed, end) };
    } else {
      position = { segment, offset: Math.max(offset, 0) };
    }
  }
  return { lines, cursor: encodeCursor(position.segment, position.offset) };
}
