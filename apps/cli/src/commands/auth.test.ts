import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DaemonClient } from "@selfhost/client-sdk";
import { afterEach, describe, expect, it } from "vitest";
import { CliSessionManager, type TransportFactory } from "../session/client.js";
import { CliVault } from "../session/vault.js";
import { runLoginCommand, runWhoamiCommand, runWorkspaceCommand } from "./auth.js";
import { testContext } from "./testing.js";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("auth & workspace commands", () => {
  it("prints current user and permissions with whoami", async () => {
    const { ctx, out, cleanup } = testContext({
      auth: {
        whoami: async () => ({
          workspaceId: "w-1",
          userId: "u-1",
          deviceId: "d-1",
          displayName: "Ada",
          workspaceName: "homelab",
          isOwner: true,
          permissions: "3",
        }),
      },
    });
    try {
      expect(await runWhoamiCommand(ctx)).toBe(0);
      expect(out.lines.join("\n")).toContain("Ada (Owner)");
      expect(out.lines.join("\n")).toContain("homelab");
    } finally {
      cleanup();
    }
  });

  it("claims a local daemon and manages saved workspaces", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-cli-auth-"));
    dirs.push(dir);
    const vault = new CliVault({ configDir: dir, keychain: null });
    const transport: TransportFactory = {
      defaultPipePath: () => "/tmp/test.sock",
      createLocal: () =>
        ({
          auth: {
            setupStatus: async () => ({ ownerClaimed: false, setupCode: "ABCD-EFGH-JKMN" }),
            redeemSetup: async () => ({
              workspaceId: "w-local",
              userId: "u-owner",
              deviceId: "d-cli",
              accessToken: "acc",
              accessTokenExpiresAt: Date.now() + 600_000,
              refreshToken: "ref",
              refreshTokenExpiresAt: Date.now() + 86_400_000,
            }),
          },
        }) as unknown as DaemonClient,
      createRemote: () => {
        throw new Error("unused");
      },
    };
    const sessions = new CliSessionManager(vault, transport);
    const { ctx, out, cleanup } = testContext({}, { sessions });
    try {
      expect(await runLoginCommand(ctx, ["--name", "Ada", "--label", "Desk"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Claimed ownership");

      out.lines.length = 0;
      expect(await runWorkspaceCommand(ctx, ["list"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Desk");

      expect(await runWorkspaceCommand(ctx, ["rename", "Desk", "Office"])).toBe(0);
      expect(vault.active()?.label).toBe("Office");

      expect(await runWorkspaceCommand(ctx, ["remove", "Office"])).toBe(0);
      expect(vault.list()).toHaveLength(0);
    } finally {
      cleanup();
    }
  });
});
