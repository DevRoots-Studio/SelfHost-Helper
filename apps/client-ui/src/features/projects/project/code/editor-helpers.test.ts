import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { CodeWorkspace, fromDisk, toDisk } from "./code-workspace";
import { packageNames } from "./completions";
import { fuzzyScore } from "./quick-open";

describe("line breaks", () => {
  it("opens a CRLF file as unchanged and saves it back with CRLF", () => {
    const disk = "const a = 1;\r\nconst b = 2;\r\n";
    const { text, eol } = fromDisk(disk);
    expect(eol).toBe("\r\n");
    const ws = new CodeWorkspace();
    ws.open("a.js");
    ws.update("a.js", { loading: false, saved: text, eol });
    ws.edited("a.js", EditorState.create({ doc: text }));
    expect(ws.file("a.js")?.dirty).toBe(false);
    expect(toDisk(text, eol)).toBe(disk);
    expect(fromDisk("a\nb").eol).toBe("\n");
  });
});

describe("tabs", () => {
  it("reopens closed tabs newest first and cycles through open ones", () => {
    const ws = new CodeWorkspace();
    for (const p of ["a", "b", "c"]) ws.open(p);
    ws.close("b");
    ws.close("c");
    expect(ws.takeClosed()).toBe("c");
    ws.open("c");
    expect(ws.takeClosed()).toBe("b");
    expect(ws.takeClosed()).toBeNull();
    ws.select("a");
    ws.cycle(1);
    expect(ws.active).toBe("c");
    ws.cycle(1);
    expect(ws.active).toBe("a");
    ws.cycle(-1);
    expect(ws.active).toBe("c");
  });
});

describe("quick open", () => {
  it("matches in order and prefers file names", () => {
    expect(fuzzyScore("src/server.ts", "xyz")).toBeNull();
    const name = fuzzyScore("src/server.ts", "server")!;
    const folder = fuzzyScore("server/src/index.ts", "server")!;
    expect(name.score).toBeGreaterThan(folder.score);
    expect(fuzzyScore("src/routes/user-list.tsx", "ulist")?.hits.at(-1)).toBe(19);
  });
});

describe("package names", () => {
  it("collects dependency names and ignores bad JSON", () => {
    expect(
      packageNames(
        JSON.stringify({ dependencies: { react: "1" }, devDependencies: { vite: "1" } }),
      ),
    ).toEqual(["react", "vite"]);
    expect(packageNames("{nope")).toEqual([]);
    expect(packageNames(null)).toEqual([]);
  });
});
