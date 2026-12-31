import { describe, expect, it } from "vitest";
import { collectLogs, logFileName, rangeStart } from "./download";

describe("log download", () => {
  it("starts ranges relative to now", () => {
    expect(rangeStart("hour", 10_000_000)).toBe(6_400_000);
    expect(rangeStart("day", 100_000_000)).toBe(13_600_000);
    expect(rangeStart("all", 5)).toBeUndefined();
  });

  it("joins pages until done", async () => {
    const pages = [
      { text: "a\n", cursor: "c1", done: false },
      { text: "b\n", cursor: "c2", done: true },
    ];
    const seen: (string | undefined)[] = [];
    const blob = await collectLogs(async (cursor) => {
      seen.push(cursor);
      return pages[seen.length - 1]!;
    });
    expect(seen).toEqual([undefined, "c1"]);
    expect(await blob.text()).toBe("a\nb\n");
  });

  it("stops if the engine stops advancing", async () => {
    let calls = 0;
    await collectLogs(async () => {
      calls++;
      return { text: "", cursor: "same", done: false };
    });
    expect(calls).toBe(2);
  });

  it("names files safely", () => {
    const at = new Date(2026, 10, 30, 14, 15, 59);
    expect(logFileName("My App!", "text", at)).toBe("my-app-logs-2026-11-30-1415.log");
    expect(logFileName("../..", "ndjson", at)).toBe("app-logs-2026-11-30-1415.ndjson");
  });
});
