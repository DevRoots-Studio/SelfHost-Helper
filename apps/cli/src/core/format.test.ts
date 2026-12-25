import { describe, expect, it } from "vitest";
import {
  ANSI_STYLE,
  formatBytes,
  formatDuration,
  formatTable,
  parseSince,
  sparkline,
  stripAnsi,
} from "./format.js";

describe("format helpers", () => {
  it("aligns table columns ignoring ANSI codes", () => {
    const lines = formatTable(
      ["NAME", { header: "PORT", align: "right" }],
      [
        [ANSI_STYLE.green("web"), "41001"],
        ["api-server", "80"],
      ],
      ANSI_STYLE,
    );
    expect(lines.map(stripAnsi)).toEqual([
      "NAME         PORT",
      "web         41001",
      "api-server     80",
    ]);
  });

  it("formats bytes and durations", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(256 * 1024 * 1024)).toBe("256 MB");
    expect(formatDuration(900)).toBe("900ms");
    expect(formatDuration(125_000)).toBe("2m 5s");
    expect(formatDuration(90_000_000)).toBe("1d 1h");
  });

  it("renders sparklines", () => {
    expect(sparkline([])).toBe("");
    expect(sparkline([0, 0, 0])).toBe("▁▁▁");
    expect(sparkline([0, 50, 100])).toBe("▁▅█");
  });

  it("parses relative and absolute since values", () => {
    const now = 1_700_000_000_000;
    expect(parseSince("1h", now)).toBe(now - 3_600_000);
    expect(parseSince("7d", now)).toBe(now - 7 * 86_400_000);
    expect(parseSince("1700000000000", now)).toBe(1_700_000_000_000);
    expect(parseSince("not-a-date", now)).toBeUndefined();
  });
});
