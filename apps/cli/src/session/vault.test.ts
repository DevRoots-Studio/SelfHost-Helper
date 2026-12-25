import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CliVault, type SavedWorkspace } from "./vault.js";

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-cli-vault-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const sampleWs: SavedWorkspace = {
  id: "ws-1",
  label: "This computer",
  kind: "local",
  endpoint: "/tmp/daemon.sock",
  workspaceId: "w-1",
  userId: "u-1",
  deviceId: "d-1",
};

describe("CliVault", () => {
  it("encrypts refresh tokens on disk and decrypts them on reload", async () => {
    const dir = tempDir();
    const vault = new CliVault({ configDir: dir, keychain: null });
    await vault.load();
    vault.save(sampleWs, "super-secret-refresh-token", { activate: true });

    const raw = fs.readFileSync(vault.filePath, "utf8");
    expect(raw).not.toContain("super-secret-refresh-token");
    expect(raw).toContain("v1.");

    const reloaded = new CliVault({ configDir: dir, keychain: null });
    await reloaded.load();
    expect(reloaded.list()).toEqual([sampleWs]);
    expect(reloaded.active()?.id).toBe("ws-1");
    expect(reloaded.refreshToken("ws-1")).toBe("super-secret-refresh-token");
  });

  it("rotates tokens, switches active workspace, renames, and removes", async () => {
    const dir = tempDir();
    const vault = new CliVault({ configDir: dir, keychain: null });
    await vault.load();
    vault.save(sampleWs, "tok-1", { activate: true });
    vault.save(
      {
        ...sampleWs,
        id: "ws-2",
        label: "Production VPS",
        kind: "remote",
        endpoint: "https://vps:7420",
        fingerprint: "SHA256:abc",
      },
      "tok-2",
    );

    vault.rotate("ws-1", "tok-1-next");
    expect(vault.refreshToken("ws-1")).toBe("tok-1-next");

    expect(vault.find("prod")?.id).toBe("ws-2");
    vault.setActive("ws-2");
    expect(vault.active()?.id).toBe("ws-2");

    vault.update("ws-2", { label: "Prod EU", customLabel: true });
    expect(vault.find("Prod EU")?.label).toBe("Prod EU");

    vault.remove("ws-2");
    expect(vault.active()?.id).toBe("ws-1");
    expect(vault.list()).toHaveLength(1);
  });
});
