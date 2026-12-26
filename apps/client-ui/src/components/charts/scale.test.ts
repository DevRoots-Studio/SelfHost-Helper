import { describe, expect, it } from "vitest";
import { formatBytes, formatDuration } from "../../features/projects/project/overview/format";
import { niceBytesMax, niceMax, runs } from "./scale";

describe("chart helpers", () => {
  it("rounds axis tops to tidy numbers", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(1.7)).toBe(2);
    expect(niceMax(230)).toBe(250);
    expect(niceMax(420)).toBe(500);
    expect(niceBytesMax(133 * 1024 ** 2)).toBe(200 * 1024 ** 2);
    expect(niceBytesMax(1.5 * 1024 ** 3)).toBe(2 * 1024 ** 3);
  });

  it("breaks the line where nothing was recorded", () => {
    const points = [0, 1, 2, 9, 10].map((t) => ({ t }));
    expect(runs(points, 2).map((run) => run.map((p) => p.t))).toEqual([
      [0, 1, 2],
      [9, 10],
    ]);
    expect(runs([], 2)).toEqual([]);
  });

  it("formats bytes and durations", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(74_907_648)).toBe("71.4 MB");
    expect(formatBytes(3 * 1024 ** 3)).toBe("3.0 GB");
    expect(formatDuration(42_000)).toBe("42s");
    expect(formatDuration(3_725_000)).toBe("1h 2m");
    expect(formatDuration(90_061_000)).toBe("1d 1h");
  });
});
