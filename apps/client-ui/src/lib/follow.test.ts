import { describe, expect, it } from "vitest";
import { shouldFollow } from "./follow";

const m = (top: number, height = 1000, client = 200) => ({ top, height, client });

describe("shouldFollow", () => {
  it("follows at the bottom", () => {
    expect(shouldFollow(m(0), m(800), false)).toBe(true);
  });
  it("stops when the user scrolls up", () => {
    expect(shouldFollow(m(800), m(500), true)).toBe(false);
  });
  it("keeps following when content grows under us", () => {
    expect(shouldFollow(m(800), m(800, 1400), true)).toBe(true);
  });
  it("keeps following when content shrinks (log trimmed)", () => {
    expect(shouldFollow(m(800), m(700, 900), true)).toBe(true);
  });
  it("stays stopped until back at the bottom", () => {
    expect(shouldFollow(m(500), m(450), false)).toBe(false);
    expect(shouldFollow(m(500), m(790), false)).toBe(true);
  });
});
