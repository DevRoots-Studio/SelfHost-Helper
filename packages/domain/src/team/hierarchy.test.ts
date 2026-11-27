import { ALL_PERMISSIONS, DANGEROUS_PERMISSIONS, Permission } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLES,
  checkMemberChange,
  checkRoleChange,
  defaultRolePermissions,
  rankOf,
  type Actor,
} from "./hierarchy.js";

const owner: Actor & { userId: string } = {
  userId: "owner",
  isOwner: true,
  permissions: ALL_PERMISSIONS,
  rolePositions: [],
};
const ops: Actor & { userId: string } = {
  userId: "ops",
  isOwner: false,
  permissions: Permission.VIEW_WORKSPACE | Permission.MANAGE_ROLES | Permission.MANAGE_MEMBERS,
  rolePositions: [20],
};
const viewer = { position: 10, permissions: Permission.VIEW_WORKSPACE };

describe("default roles", () => {
  it("are ordered by position, uniquely named", () => {
    const positions = DEFAULT_ROLES.map((r) => r.position);
    expect([...positions].sort((a, b) => b - a)).toEqual(positions);
    expect(new Set(DEFAULT_ROLES.map((r) => r.name)).size).toBe(DEFAULT_ROLES.length);
  });

  it("give no dangerous permission to non-admin roles", () => {
    for (const role of DEFAULT_ROLES.filter((r) => r.name !== "Admin")) {
      for (const name of DANGEROUS_PERMISSIONS.filter((n) => n !== "FILES_WRITE")) {
        expect(role.permissions, `${role.name} has ${name}`).not.toContain(name);
      }
    }
    expect(defaultRolePermissions(DEFAULT_ROLES[0]!)).toBe(Permission.ADMINISTRATOR);
  });
});

describe("rankOf", () => {
  it("puts the owner above every role and role-less members below", () => {
    expect(rankOf(owner)).toBe(Infinity);
    expect(rankOf({ isOwner: false, rolePositions: [10, 30] })).toBe(30);
    expect(rankOf({ isOwner: false, rolePositions: [] })).toBe(-Infinity);
  });
});

describe("checkRoleChange", () => {
  it("lets the owner manage any role", () => {
    expect(
      checkRoleChange(owner, { position: 1000, permissions: ALL_PERMISSIONS }),
    ).toBeUndefined();
  });

  it("only allows roles strictly below the actor", () => {
    expect(checkRoleChange(ops, viewer)).toBeUndefined();
    expect(checkRoleChange(ops, { ...viewer, position: 20 })).toBe("ROLE_NOT_BELOW_ACTOR");
  });

  it("only allows granting held permissions", () => {
    expect(checkRoleChange(ops, { position: 5, permissions: Permission.TERMINAL_OPEN })).toBe(
      "CANNOT_GRANT_UNHELD_PERMISSIONS",
    );
  });
});

describe("checkMemberChange", () => {
  const member = (userId: string, rolePositions: number[]) => ({
    userId,
    isOwner: false,
    rolePositions,
  });

  it("never lets anyone manage the owner", () => {
    expect(checkMemberChange(owner, { ...member("owner", []), isOwner: true })).toBe(
      "CANNOT_MANAGE_OWNER",
    );
  });

  it("does not let members change themselves", () => {
    expect(checkMemberChange(ops, member("ops", [10]))).toBe("CANNOT_MANAGE_SELF");
  });

  it("only allows members ranked below the actor", () => {
    expect(checkMemberChange(ops, member("a", [10]))).toBeUndefined();
    expect(checkMemberChange(ops, member("b", []))).toBeUndefined();
    expect(checkMemberChange(ops, member("c", [20]))).toBe("MEMBER_NOT_BELOW_ACTOR");
  });

  it("checks every role being granted", () => {
    expect(
      checkMemberChange(ops, member("a", []), [viewer, { position: 25, permissions: 0n }]),
    ).toBe("ROLE_NOT_BELOW_ACTOR");
  });
});
