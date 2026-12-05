import fs from "node:fs";
import path from "node:path";
import { compressRotated, SEGMENT_FILE, COMPRESSED_SUFFIX } from "./segments.js";

export type LogStream = "stdout" | "stderr" | "system";

/** One NDJSON line in a segment file (12-observability). */
export interface LogLine {
  ts: number;
  stream: LogStream;
  text: string;
  deploymentId?: string;
}

/** Rotate a segment once it reaches this size. */
export const SEGMENT_MAX_BYTES = 8 * 1024 * 1024;
/** Longer lines are split so one runaway write can't make a giant record. */
export const MAX_LINE_CHARS = 16 * 1024;

const dayOf = (ts: number) => new Date(ts).toISOString().slice(0, 10).replaceAll("-", "");

interface Segment {
  path: string;
  day: string;
  seq: number;
  bytes: number;
}

/**
 * Appends a process's output to `logDir/<yyyymmdd>-<seq>.ndjson` (12-observability), splitting raw
 * chunks into lines per stream. Writes are synchronous: log volume is modest and ordering matters
 * more than throughput here.
 */
export class LogWriter {
  readonly #dir: string;
  readonly #deploymentId: string | undefined;
  readonly #now: () => number;
  readonly #partial = { stdout: "", stderr: "" };
  #segment: Segment | undefined;

  constructor(dir: string, opts: { deploymentId?: string; now?: () => number } = {}) {
    this.#dir = dir;
    this.#deploymentId = opts.deploymentId;
    this.#now = opts.now ?? Date.now;
    fs.mkdirSync(dir, { recursive: true });
    // Segments left live by an earlier run (a restart or crash) are compressed now.
    compressRotated(dir);
  }

  /** Raw output from the process; complete lines are written, the rest waits for more. */
  write(stream: "stdout" | "stderr", chunk: string): void {
    const lines = (this.#partial[stream] + chunk).split(/\r?\n/);
    let rest = lines.pop() ?? "";
    if (rest.length > MAX_LINE_CHARS) {
      lines.push(rest);
      rest = "";
    }
    this.#partial[stream] = rest;
    for (const line of lines) this.line(stream, line);
  }

  /** A supervisor-authored line ("Restarting in 2s…"). */
  system(text: string): void {
    this.line("system", text);
  }

  line(stream: LogStream, text: string): void {
    let offset = 0;
    do {
      const record: LogLine = {
        ts: this.#now(),
        stream,
        text: text.slice(offset, offset + MAX_LINE_CHARS),
      };
      if (this.#deploymentId) record.deploymentId = this.#deploymentId;
      this.#append(`${JSON.stringify(record)}\n`, record.ts);
      offset += MAX_LINE_CHARS;
    } while (offset < text.length);
  }

  /** Write out any unterminated lines (on exit). */
  flush(): void {
    for (const stream of ["stdout", "stderr"] as const) {
      if (this.#partial[stream]) this.line(stream, this.#partial[stream]);
      this.#partial[stream] = "";
    }
  }

  #append(data: string, ts: number): void {
    const bytes = Buffer.byteLength(data);
    const day = dayOf(ts);
    let segment = this.#segment;
    const before = segment;
    if (!segment || segment.day !== day) segment = this.#latestSegment(day);
    if (segment.bytes > 0 && segment.bytes + bytes > SEGMENT_MAX_BYTES) {
      segment = this.#segmentAt(day, segment.seq + 1);
    }
    fs.appendFileSync(segment.path, data);
    // Rotated: the segment we moved on from is done, so it's compressed (ADR-0028). After the
    // append, so the new segment exists and is the one left alone.
    if (before?.path !== segment.path) compressRotated(this.#dir);
    segment.bytes += bytes;
    this.#segment = segment;
  }

  /** The newest segment for `day` on disk (the supervisor may have restarted), or a fresh one. */
  #latestSegment(day: string): Segment {
    let seq = 0;
    for (const name of fs.readdirSync(this.#dir)) {
      const match = SEGMENT_FILE.exec(name);
      if (match?.[1] === day) seq = Math.max(seq, Number(match[2]));
    }
    // Only compressed copies of that sequence left: don't reopen it.
    const packed = path.join(this.#dir, this.#name(day, seq) + COMPRESSED_SUFFIX);
    return this.#segmentAt(day, fs.existsSync(packed) ? seq + 1 : seq);
  }

  #segmentAt(day: string, seq: number): Segment {
    const file = path.join(this.#dir, this.#name(day, seq));
    const bytes = fs.existsSync(file) ? fs.statSync(file).size : 0;
    return { path: file, day, seq, bytes };
  }

  #name(day: string, seq: number): string {
    return `${day}-${String(seq).padStart(4, "0")}.ndjson`;
  }
}
