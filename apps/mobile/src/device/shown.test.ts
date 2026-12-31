import { describe, expect, it } from "vitest";
import { pageShown } from "./shown.js";

describe("pageShown", () => {
  const frames = (contentAt: number) => {
    let now = 0;
    const nextFrame = async () => (now += 16);
    const page = { querySelector: () => (now >= contentAt ? ({} as Element) : null) };
    return { nextFrame, page: page as unknown as Document, at: () => now };
  };

  it("waits for something to show, and for it to be drawn", async () => {
    const f = frames(800);
    await pageShown(f.page, f.nextFrame);
    expect(f.at()).toBe(832);
  });

  it("gives up on a page that stays empty", async () => {
    const f = frames(Infinity);
    await pageShown(f.page, f.nextFrame, 1000);
    expect(f.at()).toBeLessThan(1100);
  });
});
