import { describe, expect, it } from "vitest";
import {
  CODE_FONTS,
  DEFAULT_TYPOGRAPHY,
  HEADING_FONTS,
  UI_FONTS,
  fontStack,
  isFontLoaded,
  loadFont,
} from "./typography";

const GROUPS = { ui: UI_FONTS, heading: HEADING_FONTS, code: CODE_FONTS } as const;
const BUNDLED = new Set(["geist", "serif", "geist-mono", "interface", "system", "system-mono"]);

describe("font presets", () => {
  for (const [name, choices] of Object.entries(GROUPS)) {
    it(`${name}: keys and labels are unique`, () => {
      expect(new Set(choices.map((c) => c.key)).size).toBe(choices.length);
      expect(new Set(choices.map((c) => c.label)).size).toBe(choices.length);
    });

    it(`${name}: every font beyond the bundled ones loads lazily`, () => {
      for (const c of choices) {
        if (BUNDLED.has(c.key)) expect(c.load, c.key).toBeUndefined();
        else expect(c.load, c.key).toBeTypeOf("function");
      }
    });
  }

  it("defaults are bundled presets", () => {
    expect(UI_FONTS.find((c) => c.key === DEFAULT_TYPOGRAPHY.ui)?.load).toBeUndefined();
    expect(HEADING_FONTS.find((c) => c.key === DEFAULT_TYPOGRAPHY.heading)?.load).toBeUndefined();
    expect(CODE_FONTS.find((c) => c.key === DEFAULT_TYPOGRAPHY.code)?.load).toBeUndefined();
  });

  it("builds stacks for presets and custom names", () => {
    expect(fontStack(UI_FONTS, "manrope", "x")).toContain("Manrope Variable");
    expect(fontStack(CODE_FONTS, "ibm-plex-mono", "x")).toContain("IBM Plex Mono");
    expect(fontStack(HEADING_FONTS, "interface", "x")).toBe("var(--font-sans)");
    expect(fontStack(UI_FONTS, "My Font", "sans-serif")).toBe('"My Font", sans-serif');
  });

  it("loads a preset once it is requested", async () => {
    const choice = { key: "t", label: "T", stack: "T", load: () => Promise.resolve() };
    expect(isFontLoaded(choice)).toBe(false);
    await loadFont([choice], "t");
    expect(isFontLoaded(choice)).toBe(true);
    await expect(loadFont([choice], "Custom Name")).resolves.toBeUndefined();
  });
});
