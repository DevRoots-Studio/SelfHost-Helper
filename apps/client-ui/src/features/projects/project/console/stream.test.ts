import type { LogLine, TerminalLine } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { applyFilter, findAll, mergeStreams, splitByRanges } from "./stream";

const app = (ts: number, text: string, stream: LogLine["stream"] = "stdout"): LogLine => ({
  ts,
  text,
  stream,
});
const cmd = (seq: number, ts: number, text: string, stream: TerminalLine["stream"] = "stdout") =>
  ({ seq, ts, text, stream, sessionId: "s" }) satisfies TerminalLine;

describe("mergeStreams", () => {
  it("interleaves both streams by time, the app's line first on a tie", () => {
    const merged = mergeStreams(
      [app(1, "listening"), app(3, "GET /"), app(3, "GET /favicon")],
      [cmd(1, 2, "npm test", "stdin"), cmd(2, 3, "ok")],
    );
    expect(merged.map((e) => e.text)).toEqual([
      "listening",
      "npm test",
      "GET /",
      "GET /favicon",
      "ok",
    ]);
    expect(merged.map((e) => e.source)).toEqual(["app", "command", "app", "app", "command"]);
  });

  it("keeps keys stable as lines are added and unique within a time", () => {
    const before = mergeStreams([app(5, "a"), app(5, "b")], []);
    const after = mergeStreams([app(5, "a"), app(5, "b"), app(6, "c")], [cmd(9, 6, "x")]);
    expect(after.slice(0, 2).map((e) => e.key)).toEqual(before.map((e) => e.key));
    expect(new Set(after.map((e) => e.key)).size).toBe(after.length);
  });
});

describe("applyFilter", () => {
  const entries = mergeStreams(
    [app(1, "up"), app(2, "boom", "stderr")],
    [cmd(1, 3, "npm i", "stdin"), cmd(2, 4, "warn", "stderr")],
  );
  it("shows one source, or only errors from both", () => {
    expect(applyFilter(entries, "app").map((e) => e.text)).toEqual(["up", "boom"]);
    expect(applyFilter(entries, "commands").map((e) => e.text)).toEqual(["npm i", "warn"]);
    expect(applyFilter(entries, "errors").map((e) => e.text)).toEqual(["boom", "warn"]);
    expect(applyFilter(entries, "all")).toBe(entries);
  });
});

describe("findAll and splitByRanges", () => {
  it("finds every match, ignoring case, without overlaps", () => {
    expect(findAll("Error: error!", "error")).toEqual([
      [0, 5],
      [7, 12],
    ]);
    expect(findAll("aaa", "aa")).toEqual([[0, 2]]);
    expect(findAll("text", "")).toEqual([]);
  });
  it("splits text around the matches", () => {
    expect(splitByRanges("a GET b GET", findAll("a GET b GET", "get"))).toEqual([
      { text: "a ", match: null },
      { text: "GET", match: 0 },
      { text: " b ", match: null },
      { text: "GET", match: 1 },
    ]);
    expect(splitByRanges("plain", [])).toEqual([{ text: "plain", match: null }]);
  });
});
