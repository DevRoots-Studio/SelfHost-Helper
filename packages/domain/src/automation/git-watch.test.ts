import { describe, expect, it } from "vitest";
import { nextCheckDelay, splitUpstream } from "./git-watch.js";

const MIN = 60_000;
const middle = () => 0.5;

describe("nextCheckDelay", () => {
  it("waits the interval when checks work", () => {
    expect(nextCheckDelay(5, 0, middle)).toBe(5 * MIN);
    expect(nextCheckDelay(1, 0, middle)).toBe(MIN);
  });

  it("adds up to 10% jitter either way", () => {
    expect(nextCheckDelay(10, 0, () => 0)).toBe(9 * MIN);
    expect(nextCheckDelay(10, 0, () => 0.999_999)).toBeCloseTo(11 * MIN, -2);
    const seen = new Set(Array.from({ length: 50 }, () => nextCheckDelay(5, 0)));
    expect(seen.size).toBeGreaterThan(1);
    for (const d of seen) {
      expect(d).toBeGreaterThanOrEqual(4.5 * MIN);
      expect(d).toBeLessThanOrEqual(5.5 * MIN);
    }
  });

  it("backs off exponentially while checks fail, up to an hour", () => {
    expect(nextCheckDelay(5, 1, middle)).toBe(10 * MIN);
    expect(nextCheckDelay(5, 2, middle)).toBe(20 * MIN);
    expect(nextCheckDelay(5, 3, middle)).toBe(40 * MIN);
    expect(nextCheckDelay(5, 4, middle)).toBe(60 * MIN);
    expect(nextCheckDelay(5, 500, middle)).toBe(60 * MIN);
  });

  it("never backs off below a long interval", () => {
    expect(nextCheckDelay(180, 3, middle)).toBe(180 * MIN);
  });
});

describe("splitUpstream", () => {
  it("splits the remote from the branch", () => {
    expect(splitUpstream("origin/main")).toEqual({ remote: "origin", branch: "main" });
    expect(splitUpstream("upstream/feature/x")).toEqual({
      remote: "upstream",
      branch: "feature/x",
    });
    expect(splitUpstream("main")).toBeNull();
    expect(splitUpstream("origin/")).toBeNull();
  });
});
