import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SECRET_KEY_FILE, SecretBox } from "./secret-box.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-secrets-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("SecretBox", () => {
  it("round-trips, with a fresh nonce each time", () => {
    const box = new SecretBox(crypto.randomBytes(32));
    const a = box.encrypt("hunter2");
    const b = box.encrypt("hunter2");
    expect(a).not.toBe(b);
    expect(a).not.toContain("hunter2");
    expect(box.decrypt(a)).toBe("hunter2");
    expect(box.decrypt(box.encrypt(""))).toBe("");
  });

  it("detects tampering and the wrong key", () => {
    const box = new SecretBox(crypto.randomBytes(32));
    const sealed = box.encrypt("secret");
    const [v, iv, tag, data] = sealed.split(".");
    const flipped = Buffer.from(data ?? "", "base64");
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() => box.decrypt([v, iv, tag, flipped.toString("base64")].join("."))).toThrow();
    expect(() => new SecretBox(crypto.randomBytes(32)).decrypt(sealed)).toThrow();
    expect(() => box.decrypt("plain text")).toThrow(/format/);
  });

  it("creates the key once per data dir and reuses it", () => {
    const sealed = SecretBox.fromDataDir(tmp).encrypt("x");
    expect(SecretBox.fromDataDir(tmp).decrypt(sealed)).toBe("x");
    if (process.platform !== "win32") {
      expect(fs.statSync(path.join(tmp, SECRET_KEY_FILE)).mode & 0o777).toBe(0o600);
    }
  });
});
