import { describe, expect, it } from "vitest";
import { relativeTime } from "./relative-time";

const now = Date.UTC(2026, 10, 29, 12);
const hour = 3_600_000;

describe("relativeTime", () => {
  it("uses the largest whole unit", () => {
    // Words depend on the locale; check the number and the direction.
    expect(relativeTime(now + 72 * hour, now)).toMatch(/3/);
    expect(relativeTime(now + 72 * hour, now)).not.toMatch(/ago/);
    expect(relativeTime(now - 2 * hour, now)).toMatch(/2/);
    expect(relativeTime(now + 5 * 60_000, now)).toMatch(/5/);
  });

  it("says now for less than a minute", () => {
    expect(relativeTime(now + 10_000, now)).toBe(relativeTime(now, now));
  });
});
