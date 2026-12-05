import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { LogWriter, MAX_LINE_CHARS, SEGMENT_MAX_BYTES, type LogLine } from "./log-writer.js";

const dirs: string[] = [];
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-logs-"));
  dirs.push(dir);
  return dir;
};
const readSegments = (dir: string) =>
  fs
    .readdirSync(dir)
    .sort()
    .map((file) => ({
      file,
      lines: fs
        .readFileSync(path.join(dir, file), "utf8")
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as LogLine),
    }));

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const T = Date.UTC(2026, 10, 27, 12);

describe("LogWriter", () => {
  it("splits chunks into lines per stream and holds partial lines until completed", () => {
    const dir = tempDir();
    const w = new LogWriter(dir, { deploymentId: "dep-1", now: () => T });
    w.write("stdout", "hello\nwor");
    w.write("stderr", "oops\r\n");
    w.write("stdout", "ld\n");
    w.system("Started");
    w.write("stdout", "tail");
    w.flush();
    const [segment] = readSegments(dir);
    expect(segment?.file).toBe("20261127-0000.ndjson");
    expect(segment?.lines.map((l) => [l.stream, l.text])).toEqual([
      ["stdout", "hello"],
      ["stderr", "oops"],
      ["stdout", "world"],
      ["system", "Started"],
      ["stdout", "tail"],
    ]);
    expect(segment?.lines.every((l) => l.deploymentId === "dep-1" && l.ts === T)).toBe(true);
  });

  it("splits runaway lines and keeps empty ones", () => {
    const dir = tempDir();
    const w = new LogWriter(dir, { now: () => T });
    w.write("stdout", "\n");
    w.write("stdout", "x".repeat(MAX_LINE_CHARS * 2 + 5));
    w.flush();
    expect(readSegments(dir)[0]?.lines.map((l) => l.text.length)).toEqual([
      0,
      MAX_LINE_CHARS,
      MAX_LINE_CHARS,
      5,
    ]);
  });

  it("starts a new segment each day and when one is full, also after a restart", () => {
    const dir = tempDir();
    let now = T;
    const w = new LogWriter(dir, { now: () => now });
    w.system("day one");
    now += 24 * 3600_000;
    w.system("day two");
    fs.appendFileSync(path.join(dir, "20261128-0000.ndjson"), "x".repeat(SEGMENT_MAX_BYTES));
    // A new writer (the supervisor restarted) must not keep appending to the full segment.
    new LogWriter(dir, { now: () => now }).system("after restart");
    expect(fs.readdirSync(dir).sort()).toEqual([
      "20261127-0000.ndjson.zst",
      "20261128-0000.ndjson.zst",
      "20261128-0001.ndjson",
    ]);
  });
});
