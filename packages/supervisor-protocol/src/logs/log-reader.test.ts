import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readLogsAfter, tailLogs } from "./log-reader.js";
import { LogWriter } from "./log-writer.js";

const dirs: string[] = [];
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-logread-"));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const DAY = 24 * 3600_000;
const T = Date.UTC(2026, 10, 27, 12);
const texts = (page: { lines: { text: string }[] }) => page.lines.map((l) => l.text);

describe("log reader", () => {
  it("returns nothing for a service without logs", () => {
    const dir = path.join(os.tmpdir(), "selfhost-missing-logs");
    expect(tailLogs(dir, 10)).toEqual({ lines: [], cursor: "" });
    expect(readLogsAfter(dir, "", 10).lines).toEqual([]);
  });

  it("tails across segments and then follows new lines from the cursor", () => {
    const dir = tempDir();
    let now = T;
    const w = new LogWriter(dir, { now: () => now });
    w.system("a");
    w.system("b");
    now += DAY;
    w.system("c");

    const tail = tailLogs(dir, 2);
    expect(texts(tail)).toEqual(["b", "c"]);
    expect(readLogsAfter(dir, tail.cursor, 10).lines).toEqual([]);

    w.system("d");
    now += DAY;
    w.system("e");
    const next = readLogsAfter(dir, tail.cursor, 10);
    expect(texts(next)).toEqual(["d", "e"]);
    expect(readLogsAfter(dir, next.cursor, 10).lines).toEqual([]);
  });

  it("pages with a limit and never returns a half-written line", () => {
    const dir = tempDir();
    const w = new LogWriter(dir, { now: () => T });
    for (const t of ["1", "2", "3"]) w.system(t);
    const first = readLogsAfter(dir, "", 2);
    expect(texts(first)).toEqual(["1", "2"]);

    const [segment] = fs.readdirSync(dir);
    fs.appendFileSync(path.join(dir, segment ?? ""), '{"ts":1,"stream":"stdout","te');
    const second = readLogsAfter(dir, first.cursor, 10);
    expect(texts(second)).toEqual(["3"]);
    fs.appendFileSync(path.join(dir, segment ?? ""), 'xt":"4"}\n');
    expect(texts(readLogsAfter(dir, second.cursor, 10))).toEqual(["4"]);
  });
});
