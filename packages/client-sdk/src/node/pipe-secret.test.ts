import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { localPipeSecret } from "./pipe-secret.js";

describe("localPipeSecret", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-pipe-secret-"));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("is made once on Windows and read back by everyone after", () => {
    const file = path.join(dir, "made", "pipe-secret");
    const first = localPipeSecret({ platform: "win32", file });
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(localPipeSecret({ platform: "win32", file })).toBe(first);
    expect(fs.readFileSync(file, "utf8")).toBe(first);
  });

  it("replaces a damaged file instead of using what's in it", () => {
    const file = path.join(dir, "damaged");
    fs.writeFileSync(file, "not a secret");
    const secret = localPipeSecret({ platform: "win32", file });
    expect(secret).toMatch(/^[0-9a-f]{32}$/);
    expect(fs.readFileSync(file, "utf8")).toBe(secret);
  });

  it("isn't needed elsewhere, and writes nothing", () => {
    const file = path.join(dir, "unix");
    expect(localPipeSecret({ platform: "linux", file })).toBeUndefined();
    expect(fs.existsSync(file)).toBe(false);
  });
});
