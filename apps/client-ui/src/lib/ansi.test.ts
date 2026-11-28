import { describe, expect, it } from "vitest";
import { ANSI_COLORS, ansiCss, color256, parseAnsi } from "./ansi";

const E = "\x1b";

describe("parseAnsi", () => {
  it("splits colored text into styled segments", () => {
    const { segments } = parseAnsi(`${E}[32m✓${E}[39m built in ${E}[1m3.1s${E}[22m`);
    expect(segments).toEqual([
      { text: "✓", style: { fg: ANSI_COLORS[2] } },
      { text: " built in ", style: {} },
      { text: "3.1s", style: { bold: true } },
    ]);
  });

  it("supports 256 colors, truecolor, backgrounds and reset", () => {
    const { segments } = parseAnsi(`${E}[38;5;208;48;2;10;20;30mhi${E}[0m ok`);
    expect(segments[0]).toEqual({ text: "hi", style: { fg: color256(208), bg: "rgb(10,20,30)" } });
    expect(segments[1]).toEqual({ text: " ok", style: {} });
    expect(color256(232)).toBe("rgb(8,8,8)");
    expect(color256(196)).toBe("rgb(255,0,0)");
  });

  it("drops cursor codes, keeps hyperlink text and the last progress frame", () => {
    expect(parseAnsi(`${E}[2K${E}[1Gdone${E}[?25h`).segments.map((s) => s.text)).toEqual(["done"]);
    const st = `${E}\\`;
    const link = `${E}]8;;https://x.dev${st}docs${E}]8;;${st}`;
    expect(
      parseAnsi(link)
        .segments.map((s) => s.text)
        .join(""),
    ).toBe("docs");
    expect(
      parseAnsi("10%\r50%\r100%\r")
        .segments.map((s) => s.text)
        .join(""),
    ).toBe("100%");
  });

  it("turns styles into CSS", () => {
    expect(ansiCss({ fg: "red", underline: true, strike: true })).toEqual({
      color: "red",
      textDecoration: "underline line-through",
    });
    expect(ansiCss({})).toBeUndefined();
  });
});
