import { ALL_PERMISSIONS, Permission } from "@selfhost/contracts";

/** A per-project allow/deny override (ADR-0009). */
export interface PermissionOverride {
  allow: bigint;
  deny: bigint;
}

export interface PermissionSubject {
  /** The workspace owner bypasses every check. */
  isOwner: boolean;
  /** Permission bitfields of every role the member holds. */
  rolePermissions: readonly bigint[];
}

export interface ProjectOverrides {
  /** Overrides on this project targeting any of the member's roles. */
  roles: readonly PermissionOverride[];
  /** Override on this project targeting this member directly, if any. */
  member?: PermissionOverride;
}

/** Bitwise OR of all role permissions. */
export function basePermissions(subject: PermissionSubject): bigint {
  if (subject.isOwner) return ALL_PERMISSIONS;
  const base = subject.rolePermissions.reduce<bigint>((acc, bits) => acc | bits, 0n);
  return (base & Permission.ADMINISTRATOR) !== 0n ? ALL_PERMISSIONS : base;
}

/**
 * Effective permissions on a project:
 *   eff = (base & ~roleDeny) | roleAllow
 *   eff = (eff  & ~memberDeny) | memberAllow
 * Owners and ADMINISTRATOR holders are never restricted by overrides.
 */
export function effectivePermissions(
  subject: PermissionSubject,
  overrides?: ProjectOverrides,
): bigint {
  const base = basePermissions(subject);
  if (base === ALL_PERMISSIONS || !overrides) return base;

  const roleAllow = overrides.roles.reduce<bigint>((acc, o) => acc | o.allow, 0n);
  const roleDeny = overrides.roles.reduce<bigint>((acc, o) => acc | o.deny, 0n);
  let eff = (base & ~roleDeny) | roleAllow;

  if (overrides.member) {
    eff = (eff & ~overrides.member.deny) | overrides.member.allow;
  }
  return eff;
}

/**
 * Role hierarchy rule: an actor may only grant bits they hold themselves.
 * Returns the bits the actor is trying to grant but does not have.
 */
export function ungrantableBits(actorPermissions: bigint, requested: bigint): bigint {
  if (actorPermissions === ALL_PERMISSIONS) return 0n;
  return requested & ~actorPermissions;
}
