import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SavedConnection } from "@selfhost/client-sdk/broker-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ConnectionVault, KeychainUnavailable, type SecretBox } from "./vault.js";

const seal = (s: string) => `enc(${Buffer.from(s).toString("base64")})`;
const open = (s: string) => Buffer.from(s.slice(4, -1), "base64").toString();

const box = (available = true): SecretBox => ({
  available: async () => available,
  encrypt: async (s) => seal(s),
  decrypt: async (s) => ({ plain: open(s), reseal: false }),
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

  const loaded = async (secrets: SecretBox = box()) => {
    const vault = new ConnectionVault(file, secrets);
    await vault.load();
    return vault;
  };

  it("persists connections with the refresh token encrypted", async () => {
    const vault = await loaded();
    await vault.save(local, "shr_secret");
    expect(fs.readFileSync(file, "utf8")).not.toContain("shr_secret");

    const reloaded = await loaded();
    expect(reloaded.list()).toEqual([local]);
    expect(reloaded.refreshToken("c1")).toBe("shr_secret");
  });

  it("stores rotated tokens", async () => {
    const vault = await loaded();
    await vault.save(local, "shr_1");
    await vault.rotate("c1", "shr_2");
    expect((await loaded()).refreshToken("c1")).toBe("shr_2");
  });

  it("never lets an older token land on disk after a newer one", async () => {
    // Sealing is slow for the first token, fast for the next: the writes must still keep order.
    let calls = 0;
    const slow: SecretBox = {
      ...box(),
      encrypt: async (s) => {
        if (calls++ === 0) await new Promise((r) => setTimeout(r, 50));
        return seal(s);
      },
    };
    const vault = await loaded(slow);
    const first = vault.save(local, "shr_1");
    const second = vault.rotate("c1", "shr_2");
    await Promise.all([first, second]);
    expect(vault.refreshToken("c1")).toBe("shr_2");
    expect((await loaded()).refreshToken("c1")).toBe("shr_2");
  });

  it("keeps tokens in memory only when there is no keychain", async () => {
    const vault = await loaded(box(false));
    await vault.save(local, "shr_secret");
    expect(vault.refreshToken("c1")).toBe("shr_secret");
    expect(fs.readFileSync(file, "utf8")).not.toContain("shr_secret");
    expect((await loaded(box(false))).refreshToken("c1")).toBeUndefined();
  });

  it("forgets a token the keychain can't open any more, and signs in again", async () => {
    await (await loaded()).save(local, "shr_secret");
    const vault = await loaded({
      ...box(),
      decrypt: async () => {
        throw new Error("Error while decrypting the ciphertext");
      },
    });
    expect(vault.list()).toEqual([local]);
    expect(vault.refreshToken("c1")).toBeUndefined();
  });

  it("keeps a sealed token while the keychain is locked, for the next start", async () => {
    await (await loaded()).save(local, "shr_secret");
    const locked = await loaded({
      ...box(),
      decrypt: async () => {
        throw new KeychainUnavailable("temporarily unavailable");
      },
    });
    expect(locked.refreshToken("c1")).toBeUndefined();
    // A write meanwhile (a rename) must not drop it.
    await locked.update("c1", { label: "Renamed" });
    const unlocked = await loaded();
    expect(unlocked.refreshToken("c1")).toBe("shr_secret");
    expect(unlocked.list()[0]?.label).toBe("Renamed");
  });

  it("seals a token again when the keychain's key was rotated", async () => {
    await (await loaded()).save(local, "shr_secret");
    const before = fs.readFileSync(file, "utf8");
    const rotated: SecretBox = {
      available: async () => true,
      encrypt: async (s) => `new(${Buffer.from(s).toString("base64")})`,
      decrypt: async (s) =>
        s.startsWith("enc(")
          ? { plain: open(s), reseal: true }
          : { plain: Buffer.from(s.slice(4, -1), "base64").toString(), reseal: false },
    };
    const vault = await loaded(rotated);
    expect(vault.refreshToken("c1")).toBe("shr_secret");
    const after = fs.readFileSync(file, "utf8");
    expect(after).not.toBe(before);
    expect(after).toContain("new(");
    expect((await loaded(rotated)).refreshToken("c1")).toBe("shr_secret");
  });

  it.each([
    ["empty", ""],
    ["cut short", '{"version":1,"connections":[{"id"'],
    ["from an unknown version", '{"version":9,"connections":[]}'],
  ])("sets an unreadable file aside (%s) and starts without it", async (_name, content) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    const vault = await loaded();
    expect(vault.list()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(vault.setAside!, "utf8")).toBe(content);
    // And it saves again as normal.
    await vault.save(local, "shr_secret");
    expect((await loaded()).list()).toEqual([local]);
  });

  it("removes connections", async () => {
    const vault = await loaded();
    await vault.save(local, "shr");
    await vault.remove("c1");
    expect(vault.list()).toEqual([]);
    expect(vault.refreshToken("c1")).toBeUndefined();
    expect((await loaded()).list()).toEqual([]);
  });
});
