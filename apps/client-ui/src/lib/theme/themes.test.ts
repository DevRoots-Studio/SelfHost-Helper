import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  hexToHsv,
  hexToOklch,
  hsvToHex,
  oklchToHex,
  oklchToRgb,
  parseHex,
} from "./color";
import { BUILT_IN_THEMES, deriveThemeVariables } from "./themes";
import {
  fontStack,
  parseTypography,
  typographyVariables,
  UI_FONTS,
  DEFAULT_TYPOGRAPHY,
} from "./typography";

const parseCss = (value: string) => {
  const m = /oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)/.exec(value);
  if (!m) return parseHex(value)!;
  return oklchToRgb({ l: Number(m[1]) / 100, c: Number(m[2]), h: Number(m[3]) });
};

describe("color", () => {
  it("round-trips hex through HSV and OKLCH", () => {
    for (const hex of ["#1b4ed8", "#fcfcfc", "#000000", "#ff8800"]) {
      expect(hsvToHex(hexToHsv(hex))).toBe(hex);
      expect(oklchToHex(hexToOklch(hex)!)).toBe(hex);
    }
    expect(contrastRatio(parseHex("#000")!, parseHex("#fff")!)).toBeCloseTo(21, 0);
  });
});

describe("derived themes", () => {
  it("keeps text readable in every built-in theme and contrast level", () => {
    for (const theme of BUILT_IN_THEMES) {
      for (const mode of ["light", "dark"] as const) {
        for (const contrast of [50, 100, 150]) {
          const { vars, dark } = deriveThemeVariables(theme[mode], contrast);
          expect(dark).toBe(mode === "dark");
          const bg = parseCss(vars["--background"]!);
          expect(contrastRatio(parseCss(vars["--foreground"]!), bg)).toBeGreaterThanOrEqual(7);
          expect(contrastRatio(parseCss(vars["--muted-foreground"]!), bg)).toBeGreaterThanOrEqual(
            3.4,
          );
          expect(contrastRatio(parseCss(vars["--primary"]!), bg)).toBeGreaterThanOrEqual(2.9);
        }
      }
    }
  });

  it("brightens an accent that is too faint on its background", () => {
    const { vars } = deriveThemeVariables({ canvas: "#111111", accent: "#1a1a2e" });
    expect(
      contrastRatio(parseCss(vars["--primary"]!), parseHex("#111111")!),
    ).toBeGreaterThanOrEqual(2.9);
  });
});

describe("typography", () => {
  it("builds font stacks and sanitizes custom names", () => {
    expect(fontStack(UI_FONTS, "inter", "x")).toContain("Inter Variable");
    expect(fontStack(UI_FONTS, 'Fira"; }body{', "sans-serif")).toBe('"Fira body", sans-serif');
    expect(typographyVariables({ ...DEFAULT_TYPOGRAPHY, uiSize: 16 })["font-size"]).toBe(
      `calc(${(16 * 16) / 14}px * var(--text-scale, 1))`,
    );
    expect(parseTypography({ uiSize: 99 })?.uiSize).toBe(DEFAULT_TYPOGRAPHY.uiSize);
  });
});
