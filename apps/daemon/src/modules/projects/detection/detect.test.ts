import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectFolder } from "./detect.js";
import { folderSnapshot } from "./folder-snapshot.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-detect-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function tree(name: string, files: Record<string, string>): string {
  const root = path.join(tmp, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

describe("folderSnapshot", () => {
  it("indexes files as POSIX paths, skipping dependency folders", async () => {
    const root = tree("snap", {
      "package.json": "{}",
      "src/index.js": "",
      "node_modules/x/package.json": "{}",
      ".git/config": "",
    });
    const snap = folderSnapshot(root);
    expect(snap.files).toEqual(["package.json", "src/index.js"]);
    expect(await snap.readText("package.json")).toBe("{}");
    // Only indexed files can be read: no escaping the folder.
    expect(await snap.readText("../snap/package.json")).toBeUndefined();
    expect(await snap.readText("node_modules/x/package.json")).toBeUndefined();
  });
});

describe("detectFolder", () => {
  it("ranks a framework plan first and names the project after the package", async () => {
    const root = tree("shop", {
      "package.json": JSON.stringify({
        name: "@acme/storefront",
        scripts: { build: "next build", start: "next start" },
        dependencies: { next: "15.0.0" },
      }),
      "package-lock.json": "{}",
      "public/index.html": "",
    });
    const result = await detectFolder(root);
    expect(result.suggestedName).toBe("storefront");
    expect(result.plan?.detector).toBe("node");
    expect(result.explanation[0]).toBe("This is a Next.js website.");
    expect(result.alternatives).toEqual([{ detector: "static", confidence: 0.2 }]);
  });

  it("serves a plain HTML folder and falls back to the folder name", async () => {
    const result = await detectFolder(tree("portfolio", { "index.html": "<h1>hi</h1>" }));
    expect(result).toMatchObject({
      suggestedName: "portfolio",
      plan: { detector: "static", staticOutput: "." },
    });
  });

  it("says plainly when nothing matches or the folder is missing", async () => {
    const result = await detectFolder(tree("notes", { "notes.txt": "" }));
    expect(result.plan).toBeNull();
    expect(result.warnings[0]).toMatch(/couldn't tell/);
    await expect(detectFolder(path.join(tmp, "nope"))).rejects.toThrow(/no folder/);
  });
});
