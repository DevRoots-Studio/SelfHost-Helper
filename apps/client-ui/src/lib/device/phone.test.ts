import { describe, expect, it } from "vitest";
import { isPhoneSize } from "./phone";

const view = (innerWidth: number, width: number, height: number) =>
  ({ innerWidth, screen: { width, height } }) as Window;

describe("isPhoneSize", () => {
  it("holds for a phone, upright or turned", () => {
    expect(isPhoneSize(view(412, 412, 915), true)).toBe(true);
    expect(isPhoneSize(view(915, 915, 412), true)).toBe(true);
  });

  it("holds for a tablet only in a narrow split", () => {
    expect(isPhoneSize(view(800, 800, 1280), true)).toBe(false);
    expect(isPhoneSize(view(400, 800, 1280), true)).toBe(true);
  });

  it("never holds for a small window on a computer", () => {
    expect(isPhoneSize(view(430, 1920, 1080), false)).toBe(false);
  });
});
