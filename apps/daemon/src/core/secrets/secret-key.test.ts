import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SECRET_KEY_FILE, keychainAccount, loadSecretKey, type Keychain } from "./secret-key.js";

function memoryKeychain(): Keychain & { entries: Map<string, string> } {
  const entries = new Map<string, string>();
  return { entries, get: (a) => entries.get(a) ?? null, set: (a, v) => void entries.set(a, v) };
}

describe("loadSecretKey", () => {
  const dirs: string[] = [];
  const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-key-"));
    dirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const keyFile = (dir: string) => path.join(dir, SECRET_KEY_FILE);

  it("prefers SELFHOST_SECRET_KEY and validates it", async () => {
    const key = crypto.randomBytes(32);
    const loaded = await loadSecretKey({
      dataDir: tmp(),
      env: { SELFHOST_SECRET_KEY: key.toString("base64") },
      keychain: memoryKeychain(),
    });
    expect(loaded).toEqual({ key, source: "environment" });
    await expect(
      loadSecretKey({ dataDir: tmp(), env: { SELFHOST_SECRET_KEY: "short" } }),
    ).rejects.toThrow(/32 bytes/);
  });

  it("creates the key in the keychain and keeps no file", async () => {
    const dir = tmp();
    const keychain = memoryKeychain();
    const first = await loadSecretKey({ dataDir: dir, env: {}, keychain });
    expect(first.source).toBe("keychain");
    expect(fs.existsSync(keyFile(dir))).toBe(false);
    expect(keychain.entries.get(keychainAccount(dir))).toBe(first.key.toString("base64"));
    expect((await loadSecretKey({ dataDir: dir, env: {}, keychain })).key).toEqual(first.key);
  });

  it("moves an existing key file into the keychain", async () => {
    const dir = tmp();
    const old = await loadSecretKey({ dataDir: dir, env: {} }); // no keychain: file
    expect(old.source).toBe("file");
    const keychain = memoryKeychain();
    const moved = await loadSecretKey({ dataDir: dir, env: {}, keychain });
    expect(moved).toEqual({ key: old.key, source: "keychain" });
    expect(fs.existsSync(keyFile(dir))).toBe(false);
  });

  it("never deletes the file when the keychain doesn't hold the key", async () => {
    const dir = tmp();
    const old = await loadSecretKey({ dataDir: dir, env: {} });
    const forgetful: Keychain = { get: () => null, set: () => {} };
    expect(await loadSecretKey({ dataDir: dir, env: {}, keychain: forgetful })).toEqual({
      key: old.key,
      source: "file",
    });
    const broken: Keychain = {
      get: () => {
        throw new Error("locked");
      },
      set: () => {},
    };
    expect((await loadSecretKey({ dataDir: dir, env: {}, keychain: broken })).key).toEqual(old.key);
    expect(fs.existsSync(keyFile(dir))).toBe(true);
  });

  it("keeps the file's key when the keychain holds a different one", async () => {
    const dir = tmp();
    const old = await loadSecretKey({ dataDir: dir, env: {} });
    const keychain = memoryKeychain();
    keychain.set(keychainAccount(dir), crypto.randomBytes(32).toString("base64"));
    expect(await loadSecretKey({ dataDir: dir, env: {}, keychain })).toEqual({
      key: old.key,
      source: "file",
    });
    expect(fs.existsSync(keyFile(dir))).toBe(true);
  });
});
