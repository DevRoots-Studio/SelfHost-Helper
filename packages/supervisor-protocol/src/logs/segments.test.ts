import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readLogsAfter, tailLogs } from "./log-reader.js";
import { LogWriter, SEGMENT_MAX_BYTES } from "./log-writer.js";
import { compressSegment, listSegments, pruneLogs } from "./segments.js";

const dirs: string[] = [];
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-segments-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const DAY = 24 * 3600_000;
const T = Date.UTC(2026, 10, 27, 12);
const texts = (page: { lines: { text: string }[] }) => page.lines.map((l) => l.text);

describe("compressed segments", () => {
  it("compresses a segment once the writer moves on, and readers see it in order", () => {
    const dir = tempDir();
    let now = T;
    const w = new LogWriter(dir, { now: () => now });
    w.system("a");
    w.system("b");
    now += DAY;
    w.system("c");

    const files = fs.readdirSync(dir).sort();
    expect(files).toEqual(["20261127-0000.ndjson.zst", "20261128-0000.ndjson"]);
    expect(listSegments(dir)).toEqual(["20261127-0000.ndjson", "20261128-0000.ndjson"]);
    expect(texts(tailLogs(dir, 10))).toEqual(["a", "b", "c"]);
    expect(texts(readLogsAfter(dir, "", 10))).toEqual(["a", "b", "c"]);
  });

  it("compresses on rotation by size", () => {
    const dir = tempDir();
    const w = new LogWriter(dir, { now: () => T });
    const big = "x".repeat(10_000);
    for (let i = 0; i < Math.ceil(SEGMENT_MAX_BYTES / 10_000) + 5; i++) w.system(big);
    expect(fs.readdirSync(dir).sort()).toEqual([
      "20261127-0000.ndjson.zst",
      "20261127-0001.ndjson",
    ]);
    const all = readLogsAfter(dir, "", 100_000);
    expect(all.lines.length).toBe(Math.ceil(SEGMENT_MAX_BYTES / 10_000) + 5);
  });

  it("keeps a cursor valid after its segment is compressed", () => {
    const dir = tempDir();
    let now = T;
    const w = new LogWriter(dir, { now: () => now });
    w.system("a");
    const tail = tailLogs(dir, 10);
    w.system("b");
    now += DAY;
    w.system("c"); // compresses day one
    expect(texts(readLogsAfter(dir, tail.cursor, 10))).toEqual(["b", "c"]);
  });

  it("compresses what an earlier run left live, and doesn't reopen a compressed segment", () => {
    const dir = tempDir();
    let now = T;
    const first = new LogWriter(dir, { now: () => now });
    first.system("a");
    now += DAY;
    first.system("b");
    fs.rmSync(path.join(dir, "20261127-0000.ndjson.zst"));
    fs.writeFileSync(
      path.join(dir, "20261127-0000.ndjson"),
      '{"ts":1,"stream":"system","text":"old"}\n',
    );

    const second = new LogWriter(dir, { now: () => now });
    second.system("c");
    expect(fs.existsSync(path.join(dir, "20261127-0000.ndjson.zst"))).toBe(true);
    expect(fs.existsSync(path.join(dir, "20261127-0000.ndjson"))).toBe(false);
    expect(texts(readLogsAfter(dir, "", 10))).toEqual(["old", "b", "c"]);
  });

  it("starts a new segment when only a compressed one is left for the day", () => {
    const dir = tempDir();
    fs.writeFileSync(
      path.join(dir, "20261127-0003.ndjson"),
      '{"ts":1,"stream":"system","text":"x"}\n',
    );
    compressSegment(dir, "20261127-0003.ndjson");
    const w = new LogWriter(dir, { now: () => T });
    w.system("y");
    expect(fs.readdirSync(dir).sort()).toEqual([
      "20261127-0003.ndjson.zst",
      "20261127-0004.ndjson",
    ]);
  });

  it("skips a corrupt compressed segment instead of failing", () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, "20261126-0000.ndjson.zst"), "not zstd");
    fs.writeFileSync(
      path.join(dir, "20261127-0000.ndjson"),
      '{"ts":1,"stream":"system","text":"ok"}\n',
    );
    expect(texts(readLogsAfter(dir, "", 10))).toEqual(["ok"]);
  });

  it("reads only from a time on", () => {
    const dir = tempDir();
    let now = T;
    const w = new LogWriter(dir, { now: () => now });
    w.system("old");
    now += 2 * DAY;
    w.system("early");
    now += 3600_000;
    w.system("late");
    expect(texts(readLogsAfter(dir, "", 10, now - 1800_000))).toEqual(["late"]);
    expect(texts(readLogsAfter(dir, "", 10, now - 2 * 3600_000))).toEqual(["early", "late"]);
  });
});

describe("retention", () => {
  const seed = (dir: string, name: string, bytes: number, ageMs: number, now: number) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, Buffer.alloc(bytes, 97));
    const t = (now - ageMs) / 1000;
    fs.utimesSync(file, t, t);
  };

  it("removes segments past the age limit but never the newest", () => {
    const dir = tempDir();
    const now = Date.now();
    seed(dir, "20261101-0000.ndjson.zst", 10, 30 * DAY, now);
    seed(dir, "20261120-0000.ndjson.zst", 10, 5 * DAY, now);
    seed(dir, "20261121-0000.ndjson", 10, 40 * DAY, now);
    const removed = pruneLogs(dir, { maxAgeMs: 7 * DAY, maxBytes: 1e9 }, now);
    expect(removed).toBe(1);
    expect(fs.readdirSync(dir).sort()).toEqual([
      "20261120-0000.ndjson.zst",
      "20261121-0000.ndjson",
    ]);
  });

  it("removes the oldest until it fits the size limit", () => {
    const dir = tempDir();
    const now = Date.now();
    seed(dir, "20261101-0000.ndjson.zst", 100, 3 * DAY, now);
    seed(dir, "20261102-0000.ndjson.zst", 100, 2 * DAY, now);
    seed(dir, "20261103-0000.ndjson.zst", 100, 1 * DAY, now);
    seed(dir, "20261104-0000.ndjson", 100, 0, now);
    expect(pruneLogs(dir, { maxAgeMs: 30 * DAY, maxBytes: 250 }, now)).toBe(2);
    expect(fs.readdirSync(dir).sort()).toEqual([
      "20261103-0000.ndjson.zst",
      "20261104-0000.ndjson",
    ]);
  });

  it("does nothing for a missing folder", () => {
    expect(pruneLogs(path.join(os.tmpdir(), "selfhost-none"), { maxAgeMs: 1, maxBytes: 1 })).toBe(
      0,
    );
  });
});
