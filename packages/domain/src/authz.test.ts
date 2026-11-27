import { ALL_PERMISSIONS, Permission, permissionsOf } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { basePermissions, effectivePermissions, ungrantableBits } from "./authz.js";

const developer = permissionsOf("PROJECT_VIEW", "SERVICE_CONTROL", "LOGS_VIEW", "FILES_READ");
const viewer = permissionsOf("PROJECT_VIEW", "LOGS_VIEW");

describe("basePermissions", () => {
  it("ORs all roles", () => {
    const subject = { isOwner: false, rolePermissions: [viewer, permissionsOf("GIT_READ")] };
    expect(basePermissions(subject)).toBe(viewer | Permission.GIT_READ);
  });

  it("gives owners and administrators everything", () => {
    expect(basePermissions({ isOwner: true, rolePermissions: [] })).toBe(ALL_PERMISSIONS);
    expect(basePermissions({ isOwner: false, rolePermissions: [Permission.ADMINISTRATOR] })).toBe(
      ALL_PERMISSIONS,
    );
  });

  it("gives nothing without roles", () => {
    expect(basePermissions({ isOwner: false, rolePermissions: [] })).toBe(0n);
  });
});

describe("effectivePermissions", () => {
  const subject = { isOwner: false, rolePermissions: [developer] };

  it("applies role deny then role allow", () => {
    const eff = effectivePermissions(subject, {
      roles: [{ deny: Permission.SERVICE_CONTROL, allow: Permission.GIT_READ }],
    });
    expect(eff & Permission.SERVICE_CONTROL).toBe(0n);
    expect(eff & Permission.GIT_READ).toBe(Permission.GIT_READ);
  });

  it("lets a member override win over role overrides", () => {
    const eff = effectivePermissions(subject, {
      roles: [{ deny: Permission.SERVICE_CONTROL, allow: 0n }],
      member: { allow: Permission.SERVICE_CONTROL, deny: Permission.FILES_READ },
    });
    expect(eff & Permission.SERVICE_CONTROL).toBe(Permission.SERVICE_CONTROL);
    expect(eff & Permission.FILES_READ).toBe(0n);
  });

  it("never restricts owners or administrators", () => {
    const deny = { roles: [{ deny: ALL_PERMISSIONS, allow: 0n }] };
    expect(effectivePermissions({ isOwner: true, rolePermissions: [] }, deny)).toBe(
      ALL_PERMISSIONS,
    );
    expect(
      effectivePermissions({ isOwner: false, rolePermissions: [Permission.ADMINISTRATOR] }, deny),
    ).toBe(ALL_PERMISSIONS);
  });

  it("returns base permissions without overrides", () => {
    expect(effectivePermissions(subject)).toBe(developer);
  });
});

describe("ungrantableBits", () => {
  it("reports bits the actor does not hold", () => {
    expect(ungrantableBits(viewer, developer)).toBe(developer & ~viewer);
    expect(ungrantableBits(developer, viewer)).toBe(0n);
    expect(ungrantableBits(ALL_PERMISSIONS, ALL_PERMISSIONS)).toBe(0n);
  });
});
