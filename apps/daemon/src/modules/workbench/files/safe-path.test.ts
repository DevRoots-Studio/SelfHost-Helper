import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PathError, resolveInside, toRelative } from "./safe-path.js";

describe("resolveInside", () => {
  let tmp: string;
  let root: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "safe-path-"));
    root = path.join(tmp, "app");
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "outside"));
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("resolves paths inside the folder", () => {
    expect(resolveInside(root, "")).toBe(path.resolve(root));
    expect(resolveInside(root, "src/index.ts")).toBe(path.join(root, "src", "index.ts"));
    expect(resolveInside(root, "./src//new.ts")).toBe(path.join(root, "src", "new.ts"));
    expect(toRelative(root, path.join(root, "src", "a.ts"))).toBe("src/a.ts");
  });

  it("refuses to climb out", () => {
    expect(() => resolveInside(root, "../outside")).toThrow(PathError);
    expect(() => resolveInside(root, "src/../../outside")).toThrow(PathError);
    expect(() => resolveInside(root, "src\\..\\..\\outside")).toThrow(PathError);
  });

  it("refuses symlinks that point outside", () => {
    try {
      fs.symlinkSync(path.join(tmp, "outside"), path.join(root, "link"), "junction");
    } catch {
      return; // no permission to create links on this machine
    }
    expect(() => resolveInside(root, "link")).toThrow(PathError);
    expect(() => resolveInside(root, "link/secret.txt")).toThrow(PathError);
  });
});
