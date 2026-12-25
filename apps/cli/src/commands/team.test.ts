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
          link: "selfhost://join?code=ABCD-EFGH-JKMN",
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
        }),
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

      out.lines.length = 0;
      expect(await runDevicesCommand(ctx, ["list"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Laptop (CLI)");

      out.lines.length = 0;
      expect(await runAuditCommand(ctx, [])).toBe(0);
      expect(out.lines.join("\n")).toContain("project.create");

      out.lines.length = 0;
      expect(await runRemoteCommand(ctx, ["enable"])).toBe(0);
      expect(out.lines.join("\n")).toContain("SHA256:abc");
    } finally {
      cleanup();
    }
  });
});
