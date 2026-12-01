import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectionVault, type SavedConnection, type SecretBox } from "./vault.js";

const box = (available = true): SecretBox => ({
  available,
  encrypt: (s) => `enc(${Buffer.from(s).toString("base64")})`,
  decrypt: (s) => Buffer.from(s.slice(4, -1), "base64").toString(),
});

const local: SavedConnection = {
  id: "c1",
  label: "This PC",
  kind: "local",
  endpoint: "pipe",
  workspaceId: "w",
  userId: "u",
  deviceId: "d",
};

describe("ConnectionVault", () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-vault-"));
    file = path.join(dir, "nested", "connections.json");
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("persists connections with the refresh token encrypted", () => {
    const vault = new ConnectionVault(file, box());
    vault.save(local, "shr_secret");
    const raw = fs.readFileSync(file, "utf8");
    expect(raw).not.toContain("shr_secret");

    const reloaded = new ConnectionVault(file, box());
    reloaded.load();
    expect(reloaded.list()).toEqual([local]);
    expect(reloaded.refreshToken("c1")).toBe("shr_secret");
  });

  it("stores rotated tokens", () => {
    const vault = new ConnectionVault(file, box());
    vault.save(local, "shr_1");
    vault.rotate("c1", "shr_2");
    const reloaded = new ConnectionVault(file, box());
    reloaded.load();
    expect(reloaded.refreshToken("c1")).toBe("shr_2");
  });

  it("keeps tokens in memory only when there is no keychain", () => {
    const vault = new ConnectionVault(file, box(false));
    vault.save(local, "shr_secret");
    expect(vault.refreshToken("c1")).toBe("shr_secret");
    expect(fs.readFileSync(file, "utf8")).not.toContain("shr_secret");
    const reloaded = new ConnectionVault(file, box(false));
    reloaded.load();
    expect(reloaded.refreshToken("c1")).toBeUndefined();
  });

  it("treats an undecryptable token as missing", () => {
    const vault = new ConnectionVault(file, {
      ...box(),
      decrypt: () => {
        throw new Error("keychain changed");
      },
    });
    vault.save(local, "shr_secret");
    expect(vault.refreshToken("c1")).toBeUndefined();
  });

  it.each([
    ["empty", ""],
    ["cut short", '{"version":1,"connections":[{"id"'],
    ["from an unknown version", '{"version":9,"connections":[]}'],
  ])("sets an unreadable file aside (%s) and starts without it", (_name, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    const vault = new ConnectionVault(file, box());
    expect(() => vault.load()).not.toThrow();
    expect(vault.list()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(vault.setAside!, "utf8")).toBe(content);
    // And it saves again as normal.
    vault.save(local, "shr_secret");
    const reloaded = new ConnectionVault(file, box());
    reloaded.load();
    expect(reloaded.list()).toEqual([local]);
  });

  it("removes connections", () => {
    const vault = new ConnectionVault(file, box());
    vault.save(local, "shr");
    vault.remove("c1");
    expect(vault.list()).toEqual([]);
    expect(vault.refreshToken("c1")).toBeUndefined();
  });
});
