import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DaemonClient } from "@selfhost/client-sdk";
import { afterEach, describe, expect, it } from "vitest";
import { AuthError, CliSessionManager, type TransportFactory } from "./client.js";
import { CliVault } from "./vault.js";

const dirs: string[] = [];

function tempVault(): CliVault {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-cli-session-"));
  dirs.push(dir);
  return new CliVault({ configDir: dir, keychain: null });
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("CliSessionManager", () => {
  it("auto-signs into a claimed local daemon and refreshes rotated tokens", async () => {
    const vault = tempVault();
    let refreshCount = 0;
    const calls: string[] = [];

    const transport: TransportFactory = {
      defaultPipePath: () => "/tmp/local.sock",
      createLocal: (_pipe, token) =>
        ({
          auth: {
            setupStatus: async () => ({ ownerClaimed: true, setupCode: null }),
            signInLocally: async () => ({
              workspaceId: "w-1",
              userId: "u-1",
              deviceId: "d-1",
              accessToken: "acc-1",
              accessTokenExpiresAt: Date.now() - 1000, // expired immediately to test refresh
              refreshToken: "ref-1",
              refreshTokenExpiresAt: Date.now() + 86_400_000,
            }),
            refresh: async ({ refreshToken }: { refreshToken: string }) => {
              refreshCount++;
              expect(refreshToken).toBe("ref-1");
              return {
                workspaceId: "w-1",
                userId: "u-1",
                deviceId: "d-1",
                accessToken: "acc-2",
                accessTokenExpiresAt: Date.now() + 300_000,
                refreshToken: "ref-2",
                refreshTokenExpiresAt: Date.now() + 86_400_000,
              };
            },
          },
          projects: {
            list: async () => {
              calls.push(token ?? "none");
              return [];
            },
          },
        }) as unknown as DaemonClient,
      createRemote: () => {
        throw new Error("unexpected remote");
      },
    };

    const manager = new CliSessionManager(vault, transport);
    const { workspace, client } = await manager.resolveTarget();
    expect(workspace?.kind).toBe("local");
    await client.projects.list();
    expect(refreshCount).toBe(1);
    expect(calls).toEqual(["acc-2"]);
    expect(vault.refreshToken(workspace!.id)).toBe("ref-2");
  });

  it("throws AuthError when local daemon is unclaimed", async () => {
    const vault = tempVault();
    const transport: TransportFactory = {
      defaultPipePath: () => "/tmp/local.sock",
      createLocal: () =>
        ({
          auth: {
            setupStatus: async () => ({ ownerClaimed: false, setupCode: "ABCD-EFGH-JKMN" }),
          },
        }) as unknown as DaemonClient,
      createRemote: () => {
        throw new Error("unexpected");
      },
    };
    const manager = new CliSessionManager(vault, transport);
    await expect(manager.resolveTarget()).rejects.toThrow(AuthError);
  });

  it("joins a remote workspace via selfhost://join invite link with pinned fingerprint", async () => {
    const vault = tempVault();
    let seenUrl = "";
    let seenFp = "";

    const transport: TransportFactory = {
      defaultPipePath: () => "/tmp/local.sock",
      createLocal: () => {
        throw new Error("unexpected local");
      },
      createRemote: (url, fp) => {
        seenUrl = url;
        seenFp = fp ?? "";
        return {
          invites: {
            redeem: async ({ code, displayName }: { code: string; displayName: string }) => {
              expect(code).toBe("ABCD-EFGH-JKMN");
              expect(displayName).toBe("Alice");
              return {
                workspaceId: "w-remote",
                userId: "u-alice",
                deviceId: "d-cli",
                accessToken: "acc-r1",
                accessTokenExpiresAt: Date.now() + 300_000,
                refreshToken: "ref-r1",
                refreshTokenExpiresAt: Date.now() + 86_400_000,
              };
            },
          },
          auth: {
            whoami: async () => ({
              workspaceId: "w-remote",
              userId: "u-alice",
              deviceId: "d-cli",
              displayName: "Alice",
              workspaceName: "prod-server.local",
              isOwner: false,
              permissions: "1",
            }),
          },
        } as unknown as DaemonClient;
      },
    };

    const manager = new CliSessionManager(vault, transport);
    const fp = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    const link = `selfhost://join?code=ABCD-EFGH-JKMN&address=vps.example.com%3A7420&fingerprint=${encodeURIComponent(fp)}`;
    const ws = await manager.joinRemote({ link, displayName: "Alice" });
    expect(seenUrl).toBe("https://vps.example.com:7420");
    expect(seenFp).toBe(fp);
    expect(ws.label).toBe("prod-server");
    expect(vault.active()?.id).toBe(ws.id);
  });

  it("joins a tunneled workspace via clickable https://join.<domain>/join?... link without a fingerprint", async () => {
    const vault = tempVault();
    let seenUrl = "";
    let seenFp: string | undefined = "sentinel";

    const transport: TransportFactory = {
      defaultPipePath: () => "/tmp/local.sock",
      createLocal: () => {
        throw new Error("unexpected local");
      },
      createRemote: (url, fp) => {
        seenUrl = url;
        seenFp = fp;
        return {
          invites: {
            redeem: async ({ code }: { code: string }) => {
              expect(code).toBe("ABCD-EFGH-JKMN");
              return {
                workspaceId: "w-tunnel",
                userId: "u-bob",
                deviceId: "d-cli-2",
                accessToken: "acc-t1",
                accessTokenExpiresAt: Date.now() + 300_000,
                refreshToken: "ref-t1",
                refreshTokenExpiresAt: Date.now() + 86_400_000,
              };
            },
          },
          auth: {
            whoami: async () => ({
              workspaceId: "w-tunnel",
              userId: "u-bob",
              deviceId: "d-cli-2",
              displayName: "Bob",
              workspaceName: "Home Lab",
              isOwner: false,
              permissions: "1",
            }),
          },
        } as unknown as DaemonClient;
      },
    };

    const manager = new CliSessionManager(vault, transport);
    const webLink =
      "https://join.shh.example.com/join?code=ABCD-EFGH-JKMN&address=api.shh.example.com";
    const ws = await manager.joinRemote({ link: webLink, displayName: "Bob" });
    expect(seenUrl).toBe("https://api.shh.example.com");
    expect(seenFp).toBeUndefined();
    expect(ws.fingerprint).toBeUndefined();
    expect(ws.label).toBe("Home Lab");
  });
});
