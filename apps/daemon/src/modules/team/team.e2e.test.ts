import { ORPCError } from "@orpc/server";
import { Permission, parsePermissions, type SessionOutput } from "@selfhost/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

describe("team management", () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  const as = (session: SessionOutput) => daemon.client(session.accessToken);

  async function roleId(name: string): Promise<string> {
    const roles = await as(owner).roles.list();
    return roles.find((r) => r.name === name)!.id;
  }

  async function join(inviter: SessionOutput, roleNames: string[], displayName: string) {
    const roleIds = await Promise.all(roleNames.map(roleId));
    const invite = await as(inviter).invites.create({ roleIds, expiresInHours: 1 });
    return daemon.client().invites.redeem({ code: invite.code, displayName, device });
  }

  beforeEach(async () => {
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
  });
  afterEach(() => daemon.close());

  it("seeds the default roles", async () => {
    const roles = await as(owner).roles.list();
    expect(roles.map((r) => r.name)).toEqual(["Admin", "Developer", "Operator", "Viewer"]);
  });

  it("lets an invited member join with the invite's roles, once", async () => {
    const roleIds = [await roleId("Viewer")];
    const invite = await as(owner).invites.create({ roleIds, expiresInHours: 1 });
    expect(await as(owner).invites.list()).toHaveLength(1);

    const viewer = await daemon
      .client()
      .invites.redeem({ code: invite.code, displayName: "Vi", device });
    const me = await as(viewer).auth.whoami();
    expect(me.isOwner).toBe(false);
    expect(parsePermissions(me.permissions) & Permission.VIEW_WORKSPACE).toBe(
      Permission.VIEW_WORKSPACE,
    );
    expect(parsePermissions(me.permissions) & Permission.MANAGE_MEMBERS).toBe(0n);

    expect(
      await codeOf(
        daemon.client().invites.redeem({ code: invite.code, displayName: "Eve", device }),
      ),
    ).toBe("UNAUTHORIZED");
    expect(await as(owner).invites.list()).toHaveLength(0);
    const members = await as(owner).members.list();
    expect(members.map((m) => [m.displayName, m.isOwner])).toEqual([
      ["Owner", true],
      ["Vi", false],
    ]);
  });

  it("does not redeem a revoked invite", async () => {
    const invite = await as(owner).invites.create({ roleIds: [], expiresInHours: 1 });
    await as(owner).invites.revoke({ id: invite.id });
    expect(
      await codeOf(
        daemon.client().invites.redeem({ code: invite.code, displayName: "Eve", device }),
      ),
    ).toBe("UNAUTHORIZED");
    expect((await as(owner).invites.list()).map((i) => i.id)).not.toContain(invite.id);
    // The UI counts this as "already gone" (used or expired meanwhile).
    expect(await codeOf(as(owner).invites.revoke({ id: invite.id }))).toBe("NOT_FOUND");
  });

  it("enforces permissions and the role hierarchy", async () => {
    // A manager role ranked between Operator (20) and Developer (30).
    await as(owner).roles.create({
      name: "Team lead",
      color: null,
      position: 25,
      // Viewer's bits too: members can only hand out permissions they hold themselves.
      permissions: String(
        Permission.VIEW_WORKSPACE |
          Permission.PROJECT_VIEW |
          Permission.LOGS_VIEW |
          Permission.METRICS_VIEW |
          Permission.MANAGE_MEMBERS,
      ),
    });
    const lead = await join(owner, ["Team lead"], "Lead");
    const viewer = await join(owner, ["Viewer"], "Vi");
    // Operator is ranked below the lead but carries bits the lead lacks.
    expect(await codeOf(join(lead, ["Operator"], "Op"))).toBe("FORBIDDEN");

    // Viewers lack MANAGE_MEMBERS entirely.
    expect(await codeOf(as(viewer).invites.create({ roleIds: [], expiresInHours: 1 }))).toBe(
      "FORBIDDEN",
    );
    // The lead may hand out roles below them, but not above.
    expect(await codeOf(join(lead, ["Viewer"], "New viewer"))).toBe("OK");
    expect(
      await codeOf(
        as(lead).invites.create({ roleIds: [await roleId("Admin")], expiresInHours: 1 }),
      ),
    ).toBe("FORBIDDEN");
    // ...and may not create roles at all (no MANAGE_ROLES).
    expect(
      await codeOf(
        as(lead).roles.create({ name: "X", color: null, position: 1, permissions: "1" }),
      ),
    ).toBe("FORBIDDEN");
    // The owner is untouchable.
    expect(await codeOf(as(lead).members.remove({ userId: owner.userId }))).toBe("FORBIDDEN");

    // Removing a member cuts off their session immediately.
    await as(lead).members.remove({ userId: viewer.userId });
    expect(await codeOf(as(viewer).auth.whoami())).toBe("UNAUTHORIZED");
    expect(await codeOf(daemon.client().auth.refresh({ refreshToken: viewer.refreshToken }))).toBe(
      "UNAUTHORIZED",
    );
  });

  it("does not let a member grant permissions they lack via a role edit", async () => {
    const admin = await join(owner, ["Admin"], "Ad");
    // Admin holds every permission, so it may edit lower roles...
    const viewerRole = await roleId("Viewer");
    await as(admin).roles.update({ id: viewerRole, name: "Watcher" });
    // ...but not the Admin role itself (not below their highest role).
    expect(await codeOf(as(admin).roles.update({ id: await roleId("Admin"), name: "Boss" }))).toBe(
      "FORBIDDEN",
    );
  });

  it("applies role changes on the next request", async () => {
    const member = await join(owner, ["Viewer"], "Vi");
    expect(await codeOf(as(member).audit.list({}))).toBe("FORBIDDEN");
    await as(owner).members.setRoles({ userId: member.userId, roleIds: [await roleId("Admin")] });
    expect(await codeOf(as(member).audit.list({}))).toBe("OK");
  });

  it("lists and revokes devices", async () => {
    const member = await join(owner, ["Viewer"], "Vi");
    const mine = await as(member).devices.list({ all: false });
    expect(mine).toEqual([expect.objectContaining({ id: member.deviceId, current: true })]);
    expect(await codeOf(as(member).devices.list({ all: true }))).toBe("FORBIDDEN");
    expect((await as(owner).devices.list({ all: true })).map((d) => d.id).sort()).toEqual(
      [owner.deviceId, member.deviceId].sort(),
    );
    // Members cannot see or revoke other people's devices.
    expect(await codeOf(as(member).devices.revoke({ id: owner.deviceId }))).toBe("NOT_FOUND");

    await as(member).devices.revoke({ id: member.deviceId });
    expect(await codeOf(as(member).auth.whoami())).toBe("UNAUTHORIZED");
  });

  it("records an audit trail, newest first", async () => {
    await join(owner, ["Viewer"], "Vi");
    const events = await as(owner).audit.list({ limit: 10 });
    expect(events.map((e) => e.action)).toEqual([
      "member.joined",
      "invite.created",
      "workspace.owner_claimed",
    ]);
    const older = await as(owner).audit.list({ limit: 10, before: events[0]!.id });
    expect(older).toHaveLength(2);
  });

  it("tells members when the team changes", async () => {
    const viewer = await join(owner, ["Viewer"], "Vi");
    const stream = await as(viewer).events.stream();
    const changes: string[] = [];
    const reading = (async () => {
      for await (const event of stream) {
        if (event.type !== "team.changed") continue;
        changes.push(event.change);
        if (event.change === "devices") return;
      }
    })();
    await new Promise((r) => setTimeout(r, 200)); // let the subscription reach the daemon
    const role = await as(owner).roles.create({
      name: "Helper",
      color: null,
      position: 5,
      permissions: "0",
    });
    const invite = await as(owner).invites.create({ roleIds: [], expiresInHours: 1 });
    await as(owner).invites.revoke({ id: invite.id });
    const member = await join(owner, [], "Mo"); // creating its invite, then joining
    await as(owner).members.setRoles({ userId: member.userId, roleIds: [role.id] });
    await as(owner).members.remove({ userId: member.userId });
    await as(viewer).devices.revoke({ id: viewer.deviceId }); // its own, last
    await reading;
    expect(changes).toEqual([
      "roles",
      "invites",
      "invites",
      "invites",
      "members",
      "invites",
      "members",
      "members",
      "devices",
    ]);
  });
});
