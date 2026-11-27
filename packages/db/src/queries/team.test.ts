import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { identityQueries, type IdentityQueries } from "./identity.js";
import { uuidv7 } from "../core/ids.js";
import { createStore, type Store } from "../core/store.js";
import { teamQueries, type TeamQueries } from "./team.js";
import { TEST_DIALECTS } from "../testing/dialects.js";

describe.each(TEST_DIALECTS)("team queries (%s)", (_name, open) => {
  let store: Store;
  let q: TeamQueries;
  let iq: IdentityQueries;
  const ws = "ws-1";
  const role = (id: string, position: number, workspaceId = ws) => ({
    id,
    workspaceId,
    name: `Role ${id}`,
    color: null,
    position,
    permissions: String(position),
    createdAt: 1,
  });

  beforeEach(async () => {
    store = createStore(await open());
    q = teamQueries(store.t);
    iq = identityQueries(store.t);
  });
  afterEach(() => store.close());

  async function addUser(id: string, workspaceId = ws) {
    await store.run((db) => iq.insertUser(db, { id, workspaceId, displayName: id, createdAt: 1 }));
    await store.run((db) =>
      iq.insertDevice(db, {
        id: `${id}-dev`,
        workspaceId,
        userId: id,
        name: "PC",
        platform: "linux",
        createdAt: 1,
      }),
    );
  }

  it("manages roles by position, scoped to the workspace", async () => {
    await store.run((db) => q.insertRole(db, role("low", 10)));
    await store.run((db) => q.insertRole(db, role("high", 30)));
    await store.run((db) => q.insertRole(db, role("foreign", 50, "ws-2")));
    expect((await store.run((db) => q.listRoles(db, ws))).map((r) => r.id)).toEqual([
      "high",
      "low",
    ]);
    expect(
      (await store.run((db) => q.getRoles(db, ws, ["low", "foreign"]))).map((r) => r.id),
    ).toEqual(["low"]);

    await store.run((db) => q.updateRole(db, ws, "low", { name: "Renamed", position: 40 }));
    await store.run((db) => q.updateRole(db, "ws-2", "high", { name: "Hijacked" }));
    const roles = await store.run((db) => q.listRoles(db, ws));
    expect(roles.map((r) => r.name)).toEqual(["Renamed", "Role high"]);
  });

  it("deletes a role together with its assignments", async () => {
    await addUser("u1");
    await store.run((db) => q.insertRole(db, role("r1", 10)));
    await store.run((db) => q.setMemberRoles(db, ws, "u1", ["r1"]));
    await store.tx((db) => q.deleteRole(db, ws, "r1"));
    expect(await store.run((db) => q.memberRoleIds(db, ws, "u1"))).toEqual([]);
    expect(await store.run((db) => q.listRoles(db, ws))).toEqual([]);
  });

  it("replaces a member's roles and lists members with them", async () => {
    await addUser("u1");
    await addUser("u2");
    await addUser("x", "ws-2");
    await store.run((db) => q.setMemberRoles(db, ws, "u1", ["a", "b"]));
    await store.run((db) => q.setMemberRoles(db, ws, "u1", ["b"]));
    const members = await store.run((db) => q.listMembers(db, ws));
    expect(members.map((m) => [m.id, m.roleIds])).toEqual([
      ["u1", ["b"]],
      ["u2", []],
    ]);
  });

  it("removes a member: hidden, role-less, devices revoked", async () => {
    await addUser("u1");
    await store.run((db) => q.setMemberRoles(db, ws, "u1", ["a"]));
    await store.tx((db) => q.removeMember(db, ws, "u1", 5));
    expect(await store.run((db) => q.listMembers(db, ws))).toEqual([]);
    expect(await store.run((db) => q.memberRoleIds(db, ws, "u1"))).toEqual([]);
    expect(await store.run((db) => q.listDevices(db, ws))).toEqual([]);
    expect((await store.run((db) => q.getDevice(db, ws, "u1-dev")))?.revokedAt).toBe(5);
  });

  describe("invites", () => {
    const invite = (codeHash: string, expiresAt = 100) => ({
      id: uuidv7(),
      workspaceId: ws,
      codeHash,
      roleIds: ["r1"],
      createdByUserId: "owner",
      createdAt: 1,
      expiresAt,
    });

    it("redeems a pending invite exactly once", async () => {
      await store.run((db) => q.insertInvite(db, invite("c1")));
      const results = await Promise.all([
        store.run((db) => q.claimInvite(db, { codeHash: "c1", userId: "a", now: 10 })),
        store.run((db) => q.claimInvite(db, { codeHash: "c1", userId: "b", now: 10 })),
      ]);
      expect(results.filter(Boolean)).toEqual([
        { id: expect.any(String), workspaceId: ws, roleIds: ["r1"] },
      ]);
    });

    it("does not redeem expired or revoked invites", async () => {
      const revoked = invite("c2");
      await store.run((db) => q.insertInvite(db, invite("c1", 10)));
      await store.run((db) => q.insertInvite(db, revoked));
      expect(await store.run((db) => q.revokeInvite(db, ws, revoked.id, 5))).toBe(true);
      expect(await store.run((db) => q.revokeInvite(db, ws, revoked.id, 6))).toBe(false);
      expect(
        await store.run((db) => q.claimInvite(db, { codeHash: "c1", userId: "a", now: 10 })),
      ).toBeUndefined();
      expect(
        await store.run((db) => q.claimInvite(db, { codeHash: "c2", userId: "a", now: 6 })),
      ).toBeUndefined();
    });

    it("lists only pending invites", async () => {
      const pending = invite("c1");
      await store.run((db) => q.insertInvite(db, pending));
      await store.run((db) => q.insertInvite(db, invite("c2", 10)));
      const listed = await store.run((db) => q.listPendingInvites(db, ws, 20));
      expect(listed.map((i) => i.id)).toEqual([pending.id]);
    });
  });

  it("pages the audit log newest first", async () => {
    const ids = [uuidv7(), uuidv7(), uuidv7()];
    for (const [i, id] of ids.entries()) {
      await store.run((db) => iq.appendAudit(db, { id, workspaceId: ws, action: `a${i}`, at: i }));
    }
    const page1 = await store.run((db) => q.listAudit(db, ws, { limit: 2 }));
    expect(page1.map((e) => e.action)).toEqual(["a2", "a1"]);
    const page2 = await store.run((db) => q.listAudit(db, ws, { limit: 2, before: page1[1]!.id }));
    expect(page2.map((e) => e.action)).toEqual(["a0"]);
  });
});
