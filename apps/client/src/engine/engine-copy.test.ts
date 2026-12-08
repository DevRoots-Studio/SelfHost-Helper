import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  defaultEngineHome,
  prepareEngineCopy,
  pruneEngineCopies,
  runningExecutables,
  versionFolder,
} from "./engine-copy.js";

let tmp: string;
let source: string;
let home: string;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "engine-copy-"));
  source = path.join(tmp, "resources", "selfhost");
  home = path.join(tmp, "engine");
  fs.mkdirSync(path.join(source, "daemon", "dist"), { recursive: true });
  fs.writeFileSync(path.join(source, "node"), "node");
  fs.writeFileSync(path.join(source, "daemon", "dist", "main.js"), "main");
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A check that wants main.js to say "main". */
const verify = async (root: string) => {
  try {
    return fs.readFileSync(path.join(root, "daemon", "dist", "main.js"), "utf8") === "main"
      ? undefined
      : "daemon/dist/main.js was changed";
  } catch {
    return "daemon/dist/main.js is missing";
  }
};

describe("prepareEngineCopy", () => {
  it("copies the engine once per version and reuses the copy", async () => {
    const first = await prepareEngineCopy({ source, home, version: "1.2.0", verify });
    expect(first).toEqual({ ok: true, root: path.join(home, "1.2.0"), copied: true });
    expect(fs.readFileSync(path.join(home, "1.2.0", "node"), "utf8")).toBe("node");
    const again = await prepareEngineCopy({ source, home, version: "1.2.0", verify });
    expect(again).toMatchObject({ ok: true, copied: false });
    // No temporary folders are left behind.
    expect(fs.readdirSync(home)).toEqual(["1.2.0"]);
  });

  it("replaces a damaged copy", async () => {
    await prepareEngineCopy({ source, home, version: "1.2.0", verify });
    fs.writeFileSync(path.join(home, "1.2.0", "daemon", "dist", "main.js"), "evil");
    const result = await prepareEngineCopy({ source, home, version: "1.2.0", verify });
    expect(result).toMatchObject({ ok: true, copied: true });
    expect(fs.readFileSync(path.join(home, "1.2.0", "daemon", "dist", "main.js"), "utf8")).toBe(
      "main",
    );
  });

  it("reports an app whose own engine is damaged", async () => {
    fs.writeFileSync(path.join(source, "daemon", "dist", "main.js"), "evil");
    const result = await prepareEngineCopy({ source, home, version: "1.2.0", verify });
    expect(result).toEqual({ ok: false, problem: "daemon/dist/main.js was changed" });
  });

  it("keeps links as links", async () => {
    if (process.platform === "win32") return; // links need extra rights on Windows
    fs.symlinkSync(path.join("daemon", "dist"), path.join(source, "dist-link"));
    await prepareEngineCopy({ source, home, version: "1.2.0", verify });
    expect(fs.readlinkSync(path.join(home, "1.2.0", "dist-link"))).toBe(
      path.join("daemon", "dist"),
    );
  });

  it("refuses a version that isn't a plain folder name", async () => {
    expect(() => versionFolder("../x")).toThrow();
    expect(versionFolder("1.0.0-beta.2")).toBe("1.0.0-beta.2");
  });
});

describe("pruneEngineCopies", () => {
  it("keeps the current copy and the latest other one, and clears leftovers", async () => {
    const make = (name: string, age: number) => {
      fs.mkdirSync(path.join(home, name), { recursive: true });
      const when = new Date(Date.now() - age * 60_000);
      fs.utimesSync(path.join(home, name), when, when);
    };
    make("1.0.0", 30);
    make("1.1.0", 20);
    make("1.2.0", 10);
    make("1.3.0", 0);
    make(".partial-abc", 5);
    make(".trash-def", 5);
    const removed = await pruneEngineCopies(home, "1.3.0", () => []);
    expect(removed.sort()).toEqual([".partial-abc", ".trash-def", "1.0.0", "1.1.0"]);
    expect(fs.readdirSync(home).sort()).toEqual(["1.2.0", "1.3.0"]);
  });

  it("keeps a copy a program still runs from", async () => {
    ["1.0.0", "1.1.0", "1.2.0"].forEach((name, i) => {
      fs.mkdirSync(path.join(home, name), { recursive: true });
      const when = new Date(Date.now() - (3 - i) * 60_000);
      fs.utimesSync(path.join(home, name), when, when);
    });
    const supervisor = path.join(home, "1.0.0", "node");
    expect(await pruneEngineCopies(home, "1.2.0", () => [supervisor, "/usr/bin/bash"])).toEqual([]);
    expect(fs.readdirSync(home).sort()).toEqual(["1.0.0", "1.1.0", "1.2.0"]);
  });

  it("sees the programs running on this computer", () => {
    if (process.platform !== "linux" && process.platform !== "darwin") return;
    expect(runningExecutables()).toContain(fs.realpathSync(process.execPath));
  });

  it("does nothing without a home yet", async () => {
    expect(await pruneEngineCopies(path.join(tmp, "nope"), "1.0.0")).toEqual([]);
  });
});

it("puts copies out of the roaming profile on Windows", () => {
  expect(
    defaultEngineHome({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\Users\\a\\AppData\\Local" },
      homedir: "C:\\Users\\a",
    }),
  ).toBe("C:\\Users\\a\\AppData\\Local\\SelfHost Helper\\engine");
  expect(defaultEngineHome({ platform: "darwin", env: {}, homedir: "/Users/a" })).toBe(
    "/Users/a/Library/Application Support/SelfHost Helper/engine",
  );
  expect(defaultEngineHome({ platform: "linux", env: {}, homedir: "/home/a" })).toBe(
    "/home/a/.local/share/selfhost-helper/engine",
  );
});
