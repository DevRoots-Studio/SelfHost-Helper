import fs from "node:fs";
import path from "node:path";
import type { LogLine } from "./log-writer.js";

const SEGMENT = /^\d{8}-\d+\.ndjson$/;

export interface LogPage {
  lines: LogLine[];
  /** Pass back to `readLogsAfter` to get what was written since. */
  cursor: string;
}

/** Segment file names, oldest first (names sort chronologically). */
function segments(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((f) => SEGMENT.test(f))
      .sort();
  } catch {
    return [];
  }
}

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

const encodeCursor = (segment: string, offset: number) => `${segment}:${offset}`;

function decodeCursor(cursor: string): { segment: string; offset: number } | undefined {
  const match = /^(\d{8}-\d+\.ndjson):(\d+)$/.exec(cursor);
  return match ? { segment: match[1] ?? "", offset: Number(match[2]) } : undefined;
}

/** The last `limit` lines of a service's logs, and a cursor at the end. */
export function tailLogs(dir: string, limit: number): LogPage {
  const files = segments(dir);
  const newest = files.at(-1);
  if (!newest) return { lines: [], cursor: "" };
  let lines: LogLine[] = [];
  for (let i = files.length - 1; i >= 0 && lines.length < limit; i--) {
    lines = [...parse(fs.readFileSync(path.join(dir, files[i] ?? ""), "utf8")), ...lines];
  }
  const size = fs.statSync(path.join(dir, newest)).size;
  return { lines: lines.slice(-limit), cursor: encodeCursor(newest, size) };
}

/**
 * Lines written after `cursor` (from `tailLogs` or a previous call), at most `limit`. Only
 * complete lines are returned; a line still being written is picked up next time.
 */
export function readLogsAfter(dir: string, cursor: string, limit: number): LogPage {
  const files = segments(dir);
  const at = decodeCursor(cursor);
  // An unknown cursor (or none) starts from the beginning.
  let index = at ? files.indexOf(at.segment) : 0;
  let offset = at && index !== -1 ? at.offset : 0;
  if (index === -1) index = files.findIndex((f) => !at || f > at.segment);
  if (index === -1) return { lines: [], cursor };

  const lines: LogLine[] = [];
  let position = { segment: files[index] ?? "", offset };
  for (; index < files.length && lines.length < limit; index++, offset = 0) {
    const segment = files[index] ?? "";
    const buffer = fs.readFileSync(path.join(dir, segment));
    const end = buffer.lastIndexOf(0x0a) + 1; // only complete lines
    if (end > offset) {
      let consumed = offset;
      for (const raw of buffer.subarray(offset, end).toString("utf8").split("\n")) {
        if (lines.length >= limit) break;
        consumed += Buffer.byteLength(raw) + 1;
        if (!raw) continue;
        try {
          lines.push(JSON.parse(raw) as LogLine);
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
