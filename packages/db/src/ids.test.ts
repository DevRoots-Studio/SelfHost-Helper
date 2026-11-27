import { describe, expect, it } from "vitest";
import { uuidv7, uuidv7Time } from "./ids.js";

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("uuidv7", () => {
  it("has the v7 version and RFC variant bits", () => {
    for (let i = 0; i < 100; i++) expect(uuidv7()).toMatch(UUID_V7);
  });

  it("embeds the timestamp", () => {
    // Must be later than any id generated so far: the generator never goes backwards.
    const at = Date.now() + 86_400_000;
    expect(uuidv7Time(uuidv7(at))).toBe(at);
  });

  it("sorts in creation order, even within one millisecond", () => {
    const now = Date.now() + 60_000;
    const ids = Array.from({ length: 5000 }, () => uuidv7(now));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never goes backwards when the clock does", () => {
    const a = uuidv7(Date.now() + 120_000);
    const b = uuidv7(Date.now());
    expect(b > a).toBe(true);
  });
});
