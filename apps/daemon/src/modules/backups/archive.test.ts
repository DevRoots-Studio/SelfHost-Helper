import crypto from "node:crypto";
import type { BackupRows } from "@selfhost/db";
import { describe, expect, it } from "vitest";
import { SecretBox } from "../../core/secrets/secret-box.js";
import { BackupError, pack, readManifest, unpack } from "./archive.js";

const engineA = new SecretBox(crypto.randomBytes(32));
const engineB = new SecretBox(crypto.randomBytes(32));
const empty = (): BackupRows =>
  Object.fromEntries(
    [
      "workspaces",
      "users",
      "devices",
      "refreshTokens",
      "roles",
      "memberRoles",
      "invites",
      "auditEvents",
      "categories",
      "projects",
      "services",
      "deployments",
      "envVars",
      "tunnels",
      "serviceAutomation",
      "domains",
    ].map((t) => [t, []]),
  ) as unknown as BackupRows;

const manifest = {
  engineVersion: "1.0.0",
  schemaVersion: 8,
  createdAt: 1,
  workspace: { id: "ws", name: "Home" },
  trigger: "manual" as const,
};

describe("backup files", () => {
  const rows = empty();
  rows.envVars = [
    { key: "API_TOKEN", secret: true, value: engineA.encrypt("super-secret") },
    { key: "MODE", secret: false, value: "production" },
  ];
  rows.tunnels = [
    { id: "t1", token: engineA.encrypt("tunnel-token") },
    { id: "t2", token: null },
  ];
  rows.serviceAutomation = [{ serviceId: "s1", webhookSecret: engineA.encrypt("hook") }];

  it("restores on another engine, with secrets sealed under that engine's key", async () => {
    const bytes = await pack({ rows, manifest, engine: engineA, passphrase: "correct horse" });
    const text = (await import("node:zlib")).gunzipSync(bytes).toString();
    // Neither the secrets nor engine A's sealing are in the file.
    expect(text).not.toContain("super-secret");
    expect(text).not.toContain(rows.envVars[0]!.value as string);

    const { manifest: m, rows: back } = await unpack({
      bytes,
      passphrase: "correct horse",
      engine: engineB,
      schemaVersion: 8,
    });
    expect(m).toMatchObject({ workspace: { name: "Home" }, schemaVersion: 8, trigger: "manual" });
    expect(engineB.decrypt(back.envVars[0]!.value as string)).toBe("super-secret");
    expect(back.envVars[1]!.value).toBe("production");
    expect(engineB.decrypt(back.tunnels[0]!.token as string)).toBe("tunnel-token");
    expect(back.tunnels[1]!.token).toBeNull();
    expect(engineB.decrypt(back.serviceAutomation[0]!.webhookSecret as string)).toBe("hook");
    expect(await readManifest(bytes)).toMatchObject({
      workspace: { id: "ws" },
      engineVersion: "1.0.0",
    });
  });

  it("refuses a wrong passphrase, a newer schema and something that isn't a backup", async () => {
    const bytes = await pack({ rows, manifest, engine: engineA, passphrase: "right" });
    await expect(
      unpack({ bytes, passphrase: "wrong", engine: engineB, schemaVersion: 8 }),
    ).rejects.toMatchObject({
      reason: "passphrase",
    });
    await expect(
      unpack({ bytes, passphrase: "right", engine: engineB, schemaVersion: 7 }),
    ).rejects.toMatchObject({
      reason: "newer",
    });
    await expect(readManifest(Buffer.from("hello"))).rejects.toBeInstanceOf(BackupError);
  });
});
