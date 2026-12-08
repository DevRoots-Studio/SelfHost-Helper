import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MANIFEST_FILE,
  SIGNATURE_FILE,
  buildManifest,
  signManifest,
  verifyEngine,
} from "./integrity.js";

let root: string;
const keys = crypto.generateKeyPairSync("ed25519");
const privatePem = keys.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const publicPem = keys.publicKey.export({ type: "spki", format: "pem" }).toString();
// Windows needs administrator rights or developer mode for file links; junctions always work.
const linkType = process.platform === "win32" ? "junction" : "dir";

/** A small engine folder: files, and a link like pnpm's between packages. */
async function stage(sign = true) {
  fs.mkdirSync(path.join(root, "daemon", "dist"), { recursive: true });
  fs.mkdirSync(path.join(root, "store", "pkg"), { recursive: true });
  fs.writeFileSync(path.join(root, "node"), "the runtime");
  fs.writeFileSync(path.join(root, "daemon", "dist", "main.js"), "console.log('engine')");
  fs.writeFileSync(path.join(root, "store", "pkg", "index.js"), "module.exports = 1");
  fs.symlinkSync(path.join(root, "store", "pkg"), path.join(root, "daemon", "pkg"), linkType);
  const bytes = Buffer.from(JSON.stringify(await buildManifest(root, "1.2.3")));
  fs.writeFileSync(path.join(root, MANIFEST_FILE), bytes);
  if (sign) fs.writeFileSync(path.join(root, SIGNATURE_FILE), signManifest(bytes, privatePem));
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-integrity-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("buildManifest", () => {
  it("lists every file's hash and where each link leads", async () => {
    await stage();
    const manifest = await buildManifest(root, "1.2.3");
    expect(manifest.version).toBe("1.2.3");
    expect(Object.keys(manifest.entries)).toEqual([
      "daemon/dist/main.js",
      "daemon/pkg",
      "node",
      "store/pkg/index.js",
    ]);
    expect(manifest.entries["daemon/pkg"]).toBe("link:store/pkg");
    expect(manifest.entries.node).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("refuses a link that leads outside the folder", async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-outside-"));
    try {
      fs.symlinkSync(outside, path.join(root, "away"), linkType);
      await expect(buildManifest(root, "1")).rejects.toThrow(/outside/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("verifyEngine", () => {
  it("passes an intact, signed engine", async () => {
    await stage();
    expect(await verifyEngine(root, publicPem)).toEqual({ ok: true, signed: true });
  });

  it("refuses a list signed by another key, or not signed at all", async () => {
    await stage(false);
    expect(await verifyEngine(root, publicPem)).toMatchObject({ problem: /signature.*missing/ });
    const other = crypto.generateKeyPairSync("ed25519").privateKey;
    const bytes = fs.readFileSync(path.join(root, MANIFEST_FILE));
    fs.writeFileSync(
      path.join(root, SIGNATURE_FILE),
      signManifest(bytes, other.export({ type: "pkcs8", format: "pem" }).toString()),
    );
    expect(await verifyEngine(root, publicPem)).toMatchObject({ problem: /isn't signed by us/ });
  });

  it("refuses a list rewritten after signing", async () => {
    await stage();
    const file = path.join(root, MANIFEST_FILE);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("1.2.3", "1.2.4"));
    expect(await verifyEngine(root, publicPem)).toMatchObject({ ok: false });
  });

  it("names a changed, added or missing file", async () => {
    await stage();
    const main = path.join(root, "daemon", "dist", "main.js");
    fs.appendFileSync(main, ";");
    expect(await verifyEngine(root)).toEqual({
      ok: false,
      problem: "daemon/dist/main.js was changed",
    });
    fs.writeFileSync(main, "console.log('engine')");
    fs.writeFileSync(path.join(root, "daemon", "dist", "extra.js"), "");
    expect(await verifyEngine(root)).toMatchObject({ problem: "daemon/dist/extra.js was added" });
    fs.rmSync(path.join(root, "daemon", "dist", "extra.js"));
    fs.rmSync(path.join(root, "node"));
    expect(await verifyEngine(root)).toMatchObject({ problem: "node is missing" });
  });

  it("refuses a link pointed somewhere else", async () => {
    await stage();
    fs.mkdirSync(path.join(root, "store", "evil"));
    fs.rmSync(path.join(root, "daemon", "pkg"), { recursive: true, force: true });
    fs.symlinkSync(path.join(root, "store", "evil"), path.join(root, "daemon", "pkg"), linkType);
    expect(await verifyEngine(root)).toMatchObject({ problem: "daemon/pkg was changed" });
  });

  it("accepts a link an installer copied as a folder, if the copy matches", async () => {
    await stage();
    const link = path.join(root, "daemon", "pkg");
    fs.rmSync(link, { recursive: true, force: true });
    fs.cpSync(path.join(root, "store", "pkg"), link, { recursive: true });
    expect(await verifyEngine(root, publicPem)).toEqual({ ok: true, signed: true });
    fs.writeFileSync(path.join(link, "index.js"), "module.exports = 2");
    expect(await verifyEngine(root)).toMatchObject({ problem: "daemon/pkg/index.js was changed" });
  });

  it("says the list is missing", async () => {
    expect(await verifyEngine(root)).toMatchObject({ problem: /manifest\.json.*missing/ });
  });
});
