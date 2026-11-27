import { permissionsOf, type PermissionName } from "@selfhost/contracts";
import { ungrantableBits } from "../authz/authz.js";

/** Roles seeded into every new workspace (07-identity-and-permissions). Editable afterwards. */
export const DEFAULT_ROLES: readonly {
  name: string;
  position: number;
  color: string;
  permissions: readonly PermissionName[];
}[] = [
  { name: "Admin", position: 40, color: "#e11d48", permissions: ["ADMINISTRATOR"] },
  {
    name: "Developer",
    position: 30,
    color: "#2563eb",
    permissions: [
      "VIEW_WORKSPACE",
      "PROJECT_VIEW",
      "PROJECT_CREATE",
      "PROJECT_EDIT",
      "SERVICE_CONTROL",
      "SERVICE_DEPLOY",
      "ENV_VIEW",
      "ENV_EDIT",
      "LOGS_VIEW",
      "METRICS_VIEW",
      "FILES_READ",
      "FILES_WRITE",
      "GIT_READ",
      "GIT_WRITE",
      "EXPOSURE_VIEW",
    ],
  },
  {
    name: "Operator",
    position: 20,
    color: "#16a34a",
    permissions: [
      "VIEW_WORKSPACE",
      "PROJECT_VIEW",
      "SERVICE_CONTROL",
      "LOGS_VIEW",
      "METRICS_VIEW",
      "EXPOSURE_VIEW",
      "EXPOSURE_MANAGE",
      "BACKUPS_MANAGE",
    ],
  },
  {
    name: "Viewer",
    position: 10,
    color: "#64748b",
    permissions: ["VIEW_WORKSPACE", "PROJECT_VIEW", "LOGS_VIEW", "METRICS_VIEW"],
  },
];

export const defaultRolePermissions = (role: (typeof DEFAULT_ROLES)[number]): bigint =>
  permissionsOf(...role.permissions);

/** The acting member, as far as the hierarchy rules care. */
export interface Actor {
  isOwner: boolean;
  /** Effective workspace permissions. */
  permissions: bigint;
  /** Positions of the roles the actor holds. */
  rolePositions: readonly number[];
}

/** The actor's rank: the owner is above every role (07-identity-and-permissions). */
export function rankOf(actor: Pick<Actor, "isOwner" | "rolePositions">): number {
  if (actor.isOwner) return Number.POSITIVE_INFINITY;
  return actor.rolePositions.length ? Math.max(...actor.rolePositions) : Number.NEGATIVE_INFINITY;
}

export type HierarchyViolation =
  | "ROLE_NOT_BELOW_ACTOR"
  | "MEMBER_NOT_BELOW_ACTOR"
  | "CANNOT_GRANT_UNHELD_PERMISSIONS"
  | "CANNOT_MANAGE_OWNER"
  | "CANNOT_MANAGE_SELF";

/** May the actor create/edit/delete a role at `position` carrying `permissions`? */
export function checkRoleChange(
  actor: Actor,
  role: { position: number; permissions: bigint },
): HierarchyViolation | undefined {
  if (role.position >= rankOf(actor)) return "ROLE_NOT_BELOW_ACTOR";
  if (ungrantableBits(actor.permissions, role.permissions) !== 0n) {
    return "CANNOT_GRANT_UNHELD_PERMISSIONS";
  }
  return undefined;
}

/**
 * May the actor change (roles, removal, device revocation) a member?
 * `target.rolePositions` are the target's current roles; `grantedRoles` the roles being assigned.
 */
export function checkMemberChange(
  actor: Actor & { userId: string },
  target: { userId: string; isOwner: boolean; rolePositions: readonly number[] },
  grantedRoles: readonly { position: number; permissions: bigint }[] = [],
): HierarchyViolation | undefined {
  if (target.isOwner) return "CANNOT_MANAGE_OWNER";
  if (target.userId === actor.userId && !actor.isOwner) return "CANNOT_MANAGE_SELF";
  if (rankOf({ isOwner: false, rolePositions: target.rolePositions }) >= rankOf(actor)) {
    return "MEMBER_NOT_BELOW_ACTOR";
  }
  for (const role of grantedRoles) {
    const violation = checkRoleChange(actor, role);
    if (violation) return violation;
  }
  return undefined;
}
