import { describe, expect, it } from "vitest";
import { parseKeys } from "./keys.js";

describe("TUI key parser", () => {
  it("decodes arrows, tabs, paging, enter, ctrl-c, escape, and printable characters", () => {
    expect(parseKeys("\x1b[A\x1b[B\x1b[Z\t\r\x1b[5~\x1b[6~\u0003q")).toEqual([
      { type: "up" },
      { type: "down" },
      { type: "shift-tab" },
      { type: "tab" },
      { type: "enter" },
      { type: "pageup" },
      { type: "pagedown" },
      { type: "ctrl-c" },
      { type: "char", char: "q" },
    ]);
    expect(parseKeys("\x1b")).toEqual([{ type: "escape" }]);
    expect(parseKeys("\u007f")).toEqual([{ type: "backspace" }]);
  });
});
