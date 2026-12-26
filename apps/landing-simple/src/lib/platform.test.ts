import { describe, expect, it } from "vitest";
import { detectPlatform } from "./platform";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";

describe("detectPlatform", () => {
  it("names the three desktop systems", () => {
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10)).toBe("windows");
    expect(detectPlatform(MAC, 0)).toBe("mac");
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64)", 0)).toBe("linux");
  });

  it("offers no system to phones and tablets", () => {
    expect(detectPlatform("Mozilla/5.0 (Linux; Android 15; Pixel 9)", 5)).toBeNull();
    expect(detectPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", 5)).toBeNull();
    expect(detectPlatform(MAC, 5)).toBeNull();
  });
});
