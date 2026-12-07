import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { backUpV0Data, readV0Data, type V0Decrypt } from "./v0-data.js";
import { V0ImportStore } from "./v0-import-state.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-v0-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** v0's data.json as st.db writes it: each table is a JSON string. */
function writeV0(tables: { projects?: object; categories?: object }) {
  const file: Record<string, string> = {};
  if (tables.projects) file.projects = JSON.stringify(tables.projects, null, 4);
  if (tables.categories) file.categories = JSON.stringify(tables.categories, null, 4);
  fs.writeFileSync(path.join(dir, "data.json"), JSON.stringify(file, null, 4));
}

// Stands in for safeStorage: "enc:<text>" base64-encoded decrypts to <text>.
const decrypt: V0Decrypt = async (b64) => {
  const s = Buffer.from(b64, "base64").toString("utf8");
  if (!s.startsWith("enc:")) throw new Error("can't decrypt");
  return s.slice(4);
};
const encrypted = (s: string) => Buffer.from(`enc:${s}`).toString("base64");
const TOKEN = `eyJ${"a".repeat(40)}`;

describe("readV0Data", () => {
  it("finds nothing on a computer that never had v0", async () => {
    expect(await readV0Data(dir, decrypt)).toEqual({ found: false });
  });

  it("ignores a data.json that isn't v0's", async () => {
    fs.writeFileSync(path.join(dir, "data.json"), JSON.stringify({ something: "else" }));
    expect(await readV0Data(dir, decrypt)).toEqual({ found: false });
  });

  it("says when only the old SQLite file is there", async () => {
    fs.writeFileSync(path.join(dir, "projects.sqlite"), "");
    expect(await readV0Data(dir, decrypt)).toMatchObject({ found: true, legacyOnly: true });
  });

  it("reads groups and apps in v0's order, with settings, runtimes and tunnels", async () => {
    writeV0({
      categories: {
        "2": { id: 2, name: "Bots", order: 1, uuid: "c2" },
        "1": { id: 1, name: "Sites", order: 0, uuid: "c1" },
      },
      projects: {
        "1": {
          id: 1,
          uuid: "u1",
          name: "blog",
          path: "/home/me/blog",
          script: "npm run serve",
          autoStart: true,
          env: { PORT: "4000", DEBUG: 1, "bad key": "x" },
          categoryId: 1,
          order: 2,
          type: "node",
          nodeVersionId: "v20.11.0",
          tunnelMode: "token",
          encryptedTunnelToken: encrypted(TOKEN),
          autoStartTunnel: true,
        },
        "2": { id: 2, uuid: "u2", name: "bot", path: "/home/me/bot", order: 1, type: "python" },
      },
    });
    const v0 = await readV0Data(dir, decrypt);
    if (!v0.found || v0.legacyOnly) throw new Error("expected data");
    expect(v0.categories.map((c) => c.name)).toEqual(["Sites", "Bots"]);
    expect(v0.projects.map((p) => p.name)).toEqual(["bot", "blog"]);
    const blog = v0.projects[1]!;
    expect(blog).toMatchObject({
      uuid: "u1",
      script: "npm run serve",
      autoStart: true,
      categoryId: "1",
      nodeVersion: "v20.11.0",
      env: [
        { key: "PORT", value: "4000" },
        { key: "DEBUG", value: "1" },
      ],
      tunnel: { mode: "token", autoStart: true, token: TOKEN, tokenUnreadable: false },
    });
    // Defaults for what an old row doesn't have.
    expect(v0.projects[0]).toMatchObject({
      script: "npm start",
      autoStart: false,
      env: [],
      categoryId: null,
      tunnel: { mode: "quick", token: null },
    });
  });

  it("keeps settings v0 couldn't parse as text, and env saved as a JSON string", async () => {
    writeV0({
      projects: {
        "1": { id: 1, uuid: "u1", name: "a", path: "/a", env: { __raw: "A=1\nB=2" } },
        "2": { id: 2, uuid: "u2", name: "b", path: "/b", env: '{"X":"y"}' },
        "3": { id: 3, uuid: "u3", name: "c", path: "/c", env: "not json" },
      },
    });
    const v0 = await readV0Data(dir, decrypt);
    if (!v0.found || v0.legacyOnly) throw new Error("expected data");
    expect(v0.projects.map((p) => [p.rawEnv, p.env])).toEqual([
      ["A=1\nB=2", []],
      [null, [{ key: "X", value: "y" }]],
      ["not json", []],
    ]);
  });

  it("takes a token v0 saved in plain text, and flags one it can't decrypt", async () => {
    writeV0({
      projects: {
        "1": { id: 1, uuid: "u1", name: "a", path: "/a", encryptedTunnelToken: TOKEN },
        "2": { id: 2, uuid: "u2", name: "b", path: "/b", encryptedTunnelToken: "AAAA" },
      },
    });
    const v0 = await readV0Data(dir, decrypt);
    if (!v0.found || v0.legacyOnly) throw new Error("expected data");
    expect(v0.projects[0]!.tunnel).toMatchObject({ token: TOKEN, tokenUnreadable: false });
    expect(v0.projects[1]!.tunnel).toMatchObject({ token: null, tokenUnreadable: true });
  });

  it("skips rows it can't use and survives damaged tables", async () => {
    fs.writeFileSync(
      path.join(dir, "data.json"),
      JSON.stringify({
        projects: JSON.stringify({ "1": { id: 1, name: "no folder" }, "2": "junk" }),
        categories: "{not json",
      }),
    );
    const v0 = await readV0Data(dir, decrypt);
    if (!v0.found || v0.legacyOnly) throw new Error("expected data");
    expect(v0.projects).toEqual([]);
    expect(v0.categories).toEqual([]);
    expect(v0.skipped).toEqual(["app no folder has no folder"]);
  });

  it("reports a data.json that isn't JSON at all", async () => {
    fs.writeFileSync(path.join(dir, "data.json"), "{");
    expect(await readV0Data(dir, decrypt)).toMatchObject({
      found: true,
      projects: [],
      skipped: ["data.json isn't valid JSON"],
    });
  });
});

describe("backUpV0Data", () => {
  it("copies v0's data once and never overwrites the copy", () => {
    writeV0({ projects: {} });
    const backup = backUpV0Data(dir)!;
    const first = fs.readFileSync(backup, "utf8");
    writeV0({ projects: { "1": { id: 1 } } });
    backUpV0Data(dir);
    expect(fs.readFileSync(backup, "utf8")).toBe(first);
  });
});

describe("V0ImportStore", () => {
  it("starts empty, and keeps what's recorded", () => {
    const store = new V0ImportStore(path.join(dir, "v0-import.json"));
    expect(store.read()).toEqual({ imported: {}, categories: {}, dismissedAt: null });
    store.update((s) => (s.imported.u1 = { connectionId: "c", projectId: "p", at: 1 }));
    expect(store.read().imported.u1).toEqual({ connectionId: "c", projectId: "p", at: 1 });
  });

  it("treats a damaged file as empty", () => {
    fs.writeFileSync(path.join(dir, "v0-import.json"), "{");
    expect(new V0ImportStore(path.join(dir, "v0-import.json")).read().imported).toEqual({});
  });
});
