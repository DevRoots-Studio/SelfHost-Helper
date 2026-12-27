import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensurePackageManager } from "./package-managers.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-pm-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Installs pnpm with a stand-in for npm that only writes `bin`, and counts its runs. */
function ensure(bin: string) {
  const npmCli = path.join(dir, "npm.cjs");
  fs.writeFileSync(
    npmCli,
    `const fs = require("fs"), path = require("path");
const prefix = process.argv[process.argv.indexOf("--prefix") + 1];
const file = path.join(prefix, "node_modules/pnpm", ${JSON.stringify(bin)});
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, "");
fs.appendFileSync(${JSON.stringify(path.join(dir, "runs"))}, "x");`,
  );
  return ensurePackageManager({
    name: "pnpm",
    version: undefined,
    toolsDir: path.join(dir, "tools"),
    node: process.execPath,
    npmCli,
    env: process.env as Record<string, string>,
    signal: new AbortController().signal,
    log: () => {},
  });
}

describe("ensurePackageManager", () => {
  it.each(["bin/pnpm.cjs", "bin/pnpm.mjs"])("finds pnpm's script at %s, once", async (bin) => {
    const script = await ensure(bin);
    expect(script).toBe(path.join(dir, "tools/pnpm/latest/node_modules/pnpm", bin));
    expect(await ensure(bin)).toBe(script);
    expect(fs.readFileSync(path.join(dir, "runs"), "utf8")).toBe("x");
  });

  it("says what it looked for when the script is missing", async () => {
    await expect(ensure("pnpm")).rejects.toThrow(
      "installed without node_modules/pnpm/bin/pnpm.mjs or",
    );
  });
});
