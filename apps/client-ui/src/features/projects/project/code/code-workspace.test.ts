import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import { CodeWorkspace } from "./code-workspace";

describe("CodeWorkspace", () => {
  it("opens, edits and closes files, tracking unsaved changes", () => {
    const ws = new CodeWorkspace();
    const listener = vi.fn();
    ws.subscribe(listener);
    ws.open("src/a.ts");
    ws.update("src/a.ts", { loading: false, saved: "one" });
    ws.open("src/b.ts");
    expect(ws.active).toBe("src/b.ts");

    const before = ws.files;
    ws.edited("src/a.ts", EditorState.create({ doc: "one" }));
    expect(ws.files).toBe(before); // not dirty: nothing re-renders
    ws.edited("src/a.ts", EditorState.create({ doc: "two" }));
    expect(ws.file("src/a.ts")?.dirty).toBe(true);
    expect(ws.files).not.toBe(before);

    ws.close("src/b.ts");
    expect(ws.active).toBe("src/a.ts");
    expect(listener).toHaveBeenCalled();
  });

  it("follows renames and deletes of open files and folders", () => {
    const ws = new CodeWorkspace();
    ws.open("src/a.ts");
    ws.open("src/lib/b.ts");
    ws.moved("src", "app");
    expect(ws.files.map((f) => f.path)).toEqual(["app/a.ts", "app/lib/b.ts"]);
    expect(ws.active).toBe("app/lib/b.ts");
    ws.moved("app/lib", null);
    expect(ws.files.map((f) => f.path)).toEqual(["app/a.ts"]);
    expect(ws.active).toBe("app/a.ts");
  });
});
