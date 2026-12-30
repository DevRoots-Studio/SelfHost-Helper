import { describe, expect, it } from "vitest";
import {
  runAuditCommand,
  runDevicesCommand,
  runInvitesCommand,
  runMembersCommand,
  runRemoteCommand,
  runRolesCommand,
} from "./team.js";
import { testContext } from "./testing.js";

describe("team & remote access commands", () => {
  it("lists members, creates roles with named permissions, creates invites, and toggles remote access", async () => {
    let createdBits = "";
    const { ctx, out, cleanup } = testContext({
      members: {
        list: async () => [
          { id: "u1", displayName: "Ada", isOwner: true, roleIds: [], createdAt: 1000 },
        ],
      },
      roles: {
        list: async () => [
          {
            id: "r1",
            name: "Developer",
            color: "#3b82f6",
            position: 50,
            permissions: "1",
            createdAt: 1000,
          },
        ],
        create: async ({
          name,
          color,
          position,
          permissions,
        }: {
          name: string;
          color: string | null;
          position: number;
          permissions: string;
        }) => {
          createdBits = permissions;
          return { id: "r2", name, color, position, permissions, createdAt: 2000 };
        },
      },
      invites: {
        create: async () => ({
          id: "inv-1",
          roleIds: ["r1"],
          createdByUserId: "u1",
          createdAt: 1000,
          expiresAt: 2000,
          code: "ABCD-EFGH-JKMN",
          link: "selfhost://join?code=ABCD-EFGH-JKMN&address=api.shh.example.com",
          webLink:
            "https://join.shh.example.com/join?code=ABCD-EFGH-JKMN&address=api.shh.example.com",
          transport: "tunnel" as const,
        }),
      },
      devices: {
        list: async () => [
          {
            id: "d1",
            userId: "u1",
            name: "Laptop (CLI)",
            platform: "linux",
            createdAt: 1000,
            lastSeenAt: 1500,
            current: true,
          },
        ],
      },
      audit: {
        list: async () => [
          {
            id: "a1",
            actorUserId: "u1",
            actorDeviceId: "d1",
            action: "project.create",
            target: "p1",
            metadata: {},
            at: 1500,
          },
        ],
      },
      remoteAccess: {
        update: async ({ enabled }: { enabled: boolean }) => ({
          enabled,
          host: "0.0.0.0",
          port: 7420,
          managedByEnvironment: false,
          listening: enabled,
          fingerprint: "SHA256:abc",
          error: null,
          tunnel: {
            mode: "off" as const,
            configured: false,
            autoStart: false,
            state: "off" as const,
            apiUrl: null,
            joinUrl: null,
            hooksUrl: null,
            statusUrl: null,
            subdomains: null,
            originUrl: null,
            error: null,
            logs: [],
          },
        }),
        startTunnel: async ({
          mode,
          baseDomain,
        }: {
          mode: "quick" | "token";
          baseDomain?: string;
        }) => ({
          enabled: false,
          host: "0.0.0.0",
          port: 7443,
          managedByEnvironment: false,
          listening: false,
          fingerprint: "SHA256:abc",
          error: null,
          tunnel: {
            mode,
            configured: true,
            autoStart: true,
            state: "online" as const,
            apiUrl: baseDomain ? `https://api.${baseDomain}` : "https://demo.trycloudflare.com",
            joinUrl: baseDomain ? `https://join.${baseDomain}` : "https://demo.trycloudflare.com",
            hooksUrl: baseDomain ? `https://hooks.${baseDomain}` : "https://demo.trycloudflare.com",
            statusUrl: baseDomain
              ? `https://status.${baseDomain}`
              : "https://demo.trycloudflare.com",
            subdomains: baseDomain
              ? {
                  baseDomain,
                  prefixes: {
                    api: "api",
                    join: "join",
                    hooks: "hooks",
                    status: "status",
                    apps: "apps",
                  },
                  api: `api.${baseDomain}`,
                  join: `join.${baseDomain}`,
                  hooks: `hooks.${baseDomain}`,
                  status: `status.${baseDomain}`,
                  appsBase: `apps.${baseDomain}`,
                  appsPattern: `*.apps.${baseDomain}`,
                }
              : null,
            originUrl: "https://127.0.0.1:7443",
            error: null,
            logs: [],
          },
        }),
        stopTunnel: async () => ({
          enabled: false,
          host: "0.0.0.0",
          port: 7443,
          managedByEnvironment: false,
          listening: false,
          fingerprint: "SHA256:abc",
          error: null,
          tunnel: {
            mode: "token" as const,
            configured: true,
            autoStart: false,
            state: "off" as const,
            apiUrl: null,
            joinUrl: null,
            hooksUrl: null,
            statusUrl: null,
            subdomains: null,
            originUrl: null,
            error: null,
            logs: [],
          },
        }),
        updateSubdomains: async ({
          baseDomain,
          overrides,
          appHostPattern,
        }: {
          baseDomain: string | null;
          overrides?: { api?: string | null };
          appHostPattern?: string | null;
        }) => {
          const clean = baseDomain?.replace(/^\*\./, "") ?? "";
          return {
            enabled: false,
            host: "0.0.0.0",
            port: 7443,
            managedByEnvironment: false,
            listening: false,
            fingerprint: "SHA256:abc",
            error: null,
            tunnel: {
              mode: "token" as const,
              configured: true,
              autoStart: true,
              state: "online" as const,
              apiUrl: clean ? `https://${overrides?.api ?? `api.${clean}`}` : null,
              joinUrl: clean ? `https://join.${clean}` : null,
              hooksUrl: clean ? `https://hooks.${clean}` : null,
              statusUrl: clean ? `https://status.${clean}` : null,
              subdomains: clean
                ? {
                    baseDomain: clean,
                    prefixes: {
                      api: "api",
                      join: "join",
                      hooks: "hooks",
                      status: "status",
                      apps: baseDomain?.startsWith("*.") ? "" : "apps",
                    },
                    ...(overrides?.api ? { overrides: { api: overrides.api } } : {}),
                    api: overrides?.api ?? `api.${clean}`,
                    join: `join.${clean}`,
                    hooks: `hooks.${clean}`,
                    status: `status.${clean}`,
                    appsBase: baseDomain?.startsWith("*.") ? clean : `apps.${clean}`,
                    appsPattern: baseDomain?.startsWith("*.") ? `*.${clean}` : `*.apps.${clean}`,
                    appHostPattern: appHostPattern ?? null,
                  }
                : null,
              originUrl: "https://127.0.0.1:7443",
              error: null,
              logs: [],
            },
          };
        },
      },
    });

    try {
      expect(await runMembersCommand(ctx, ["list"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Ada");

      out.lines.length = 0;
      expect(
        await runRolesCommand(ctx, [
          "create",
          "Deployer",
          "--permissions",
          "VIEW_WORKSPACE,PROJECT_VIEW,SERVICE_DEPLOY",
        ]),
      ).toBe(0);
      expect(BigInt(createdBits) > 0n).toBe(true);

      out.lines.length = 0;
      expect(await runInvitesCommand(ctx, ["create", "--role", "Developer"])).toBe(0);
      expect(out.lines.join("\n")).toContain("ABCD-EFGH-JKMN");
      expect(out.lines.join("\n")).toContain("https://join.shh.example.com/join");
      expect(out.lines.join("\n")).toContain("Cloudflare tunnel");

      out.lines.length = 0;
      expect(await runDevicesCommand(ctx, ["list"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Laptop (CLI)");

      out.lines.length = 0;
      expect(await runAuditCommand(ctx, [])).toBe(0);
      expect(out.lines.join("\n")).toContain("project.create");

      out.lines.length = 0;
      expect(await runRemoteCommand(ctx, ["enable"])).toBe(0);
      expect(out.lines.join("\n")).toContain("SHA256:abc");

      out.lines.length = 0;
      expect(
        await runRemoteCommand(ctx, [
          "tunnel",
          "start",
          "--token",
          "eyJhIjoiZmFrZS10b2tlbi1mb3ItdGVzdGluZy1vbmx5In0=",
          "--domain",
          "shh.example.com",
        ]),
      ).toBe(0);
      expect(out.lines.join("\n")).toContain("https://api.shh.example.com");
      expect(out.lines.join("\n")).toContain("https://join.shh.example.com");
      expect(out.lines.join("\n")).toContain("https://hooks.shh.example.com");
      expect(out.lines.join("\n")).toContain("https://status.shh.example.com");
      expect(out.lines.join("\n")).toContain("*.apps.shh.example.com");

      out.lines.length = 0;
      expect(
        await runRemoteCommand(ctx, [
          "subdomains",
          "--domain",
          "*.workspace1.example.com",
          "--api-host",
          "engine.custom.io",
          "--app-pattern",
          "*.workspace1.example.com",
        ]),
      ).toBe(0);
      expect(out.lines.join("\n")).toContain("engine.custom.io");
      expect(out.lines.join("\n")).toContain("*.workspace1.example.com");
      expect(out.lines.join("\n")).toContain("App pattern: *.workspace1.example.com");

      out.lines.length = 0;
      expect(await runRemoteCommand(ctx, ["tunnel", "stop"])).toBe(0);
      expect(out.lines.join("\n")).toContain("stopped");
    } finally {
      cleanup();
    }
  });
});
