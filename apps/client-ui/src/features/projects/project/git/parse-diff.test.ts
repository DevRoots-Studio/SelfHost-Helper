import { describe, expect, it } from "vitest";
import { diffStats, parseDiff } from "./parse-diff";

describe("parseDiff", () => {
  it("numbers both sides of each hunk", () => {
    const rows = parseDiff(
      [
        "diff --git a/a.js b/a.js",
        "index 1..2 100644",
        "--- a/a.js",
        "+++ b/a.js",
        "@@ -1,3 +1,3 @@ function main() {",
        " keep",
        "-old",
        "+new",
        " tail",
        "\\ No newline at end of file",
        "",
      ].join("\n"),
    );
    expect(rows).toEqual([
      { kind: "hunk", text: "function main() {" },
      { kind: "ctx", old: 1, new: 1, text: "keep" },
      { kind: "del", old: 2, text: "old" },
      { kind: "add", new: 2, text: "new" },
      { kind: "ctx", old: 3, new: 3, text: "tail" },
      { kind: "meta", text: "No newline at end of file" },
    ]);
    expect(diffStats(rows)).toEqual({ added: 1, removed: 1 });
  });

  it("shows new files and folder listings", () => {
    expect(parseDiff("--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+a\n+b")).toEqual([
      { kind: "hunk", text: "" },
      { kind: "add", new: 1, text: "a" },
      { kind: "add", new: 2, text: "b" },
    ]);
    expect(parseDiff("new folder src/\n+a.ts\n+b.ts")).toEqual([
      { kind: "meta", text: "new folder src/" },
      { kind: "add", text: "a.ts" },
      { kind: "add", text: "b.ts" },
    ]);
  });
});
