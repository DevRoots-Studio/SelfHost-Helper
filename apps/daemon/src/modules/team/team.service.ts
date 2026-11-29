import { ORPCError } from "@orpc/server";
import { Permission, parsePermissions, type Member, type Role } from "@selfhost/contracts";
import {
  identityQueries,
  teamQueries,
  uuidv7,
  type Db,
  type IdentityQueries,
  type RoleRow,
  type Store,
  type TeamQueries,
} from "@selfhost/db";
import {
  checkMemberChange,
  checkRoleChange,
  type Actor,
  type HierarchyViolation,
} from "@selfhost/domain";
import type { DomainEvents } from "@selfhost/contracts";
import type { EventBus } from "../../core/events/event-bus.js";
import type { AccessTokens } from "../auth/access-tokens.js";
import { generateShortCode, hashSecret } from "../auth/secrets.js";
import type { Caller } from "../../gateway/access.js";

const HOUR_MS = 60 * 60 * 1000;

const MESSAGES: Record<HierarchyViolation, string> = {
  ROLE_NOT_BELOW_ACTOR: "You can only manage roles below your highest role",
  MEMBER_NOT_BELOW_ACTOR: "You can only manage members ranked below you",
  CANNOT_GRANT_UNHELD_PERMISSIONS: "You can only grant permissions you have yourself",
  CANNOT_MANAGE_OWNER: "The workspace owner cannot be changed this way",
  CANNOT_MANAGE_SELF: "You cannot change your own membership",
};

function forbid(violation: HierarchyViolation | undefined): void {
  if (violation) {
    throw new ORPCError("FORBIDDEN", { message: MESSAGES[violation], data: { reason: violation } });
  }
}

const notFound = (what: string) => new ORPCError("NOT_FOUND", { message: `${what} not found` });

const toRole = (row: RoleRow): Role => ({
  id: row.id,
  name: row.name,
  color: row.color,
  position: row.position,
  permissions: row.permissions,
  createdAt: row.createdAt,
});

const asGranted = (row: RoleRow) => ({
  position: row.position,
  permissions: parsePermissions(row.permissions),
});

/**
 * Roles, members, invites, devices and the audit log (07-identity-and-permissions).
 * The access gate has already checked the procedure's permission; this enforces the hierarchy.
 */
export class TeamService {
  readonly #team: TeamQueries;
  readonly #id: IdentityQueries;
  readonly #now: () => number;

  constructor(
    private readonly store: Store,
    private readonly accessTokens: AccessTokens,
    now: () => number = Date.now,
    private readonly events?: EventBus,
  ) {
    this.#team = teamQueries(store.t);
    this.#id = identityQueries(store.t);
    this.#now = now;
  }

  /** Tell open clients what changed, once the change is saved. */
  async #changed<T>(
    caller: Caller,
    change: DomainEvents["team.changed"]["change"],
    work: Promise<T>,
  ): Promise<T> {
    const result = await work;
    this.events?.emit("team.changed", caller.workspaceId, { change });
    return result;
  }

  // ---- roles ---------------------------------------------------------------------------------

  async listRoles(caller: Caller): Promise<Role[]> {
    const rows = await this.store.run((db) => this.#team.listRoles(db, caller.workspaceId));
    return rows.map(toRole);
  }

  async createRole(
    caller: Caller,
    input: { name: string; color: string | null; position: number; permissions: string },
  ): Promise<Role> {
    return this.#changed(
      caller,
      "roles",
      this.store.tx(async (db) => {
        const actor = await this.#actor(db, caller);
        forbid(
          checkRoleChange(actor, { ...input, permissions: parsePermissions(input.permissions) }),
        );
        const row: RoleRow = {
          id: uuidv7(),
          workspaceId: caller.workspaceId,
          ...input,
          createdAt: this.#now(),
        };
        await this.#nameMustBeFree(db, caller.workspaceId, input.name);
        await this.#team.insertRole(db, row);
        await this.#audit(db, caller, "role.created", row.id, { name: row.name });
        return toRole(row);
      }),
    );
  }

  async updateRole(
    caller: Caller,
    input: {
      id: string;
      name?: string;
      color?: string | null;
      position?: number;
      permissions?: string;
    },
  ): Promise<Role> {
    return this.#changed(
      caller,
      "roles",
      this.store.tx(async (db) => {
        const actor = await this.#actor(db, caller);
        const current = await this.#role(db, caller.workspaceId, input.id);
        // The role must be manageable both as it is now and as it will be.
        forbid(checkRoleChange(actor, asGranted(current)));
        const { id, ...patch } = input;
        const next = { ...current, ...patch };
        forbid(checkRoleChange(actor, asGranted(next)));
        if (patch.name !== undefined && patch.name !== current.name) {
          await this.#nameMustBeFree(db, caller.workspaceId, patch.name);
        }
        await this.#team.updateRole(db, caller.workspaceId, id, patch);
        await this.#audit(db, caller, "role.updated", id, { changes: Object.keys(patch) });
        return toRole(next);
      }),
    );
  }

  async deleteRole(caller: Caller, id: string): Promise<{ id: string }> {
    return this.#changed(
      caller,
      "roles",
      this.store.tx(async (db) => {
        const actor = await this.#actor(db, caller);
        const current = await this.#role(db, caller.workspaceId, id);
        forbid(checkRoleChange(actor, asGranted(current)));
        await this.#team.deleteRole(db, caller.workspaceId, id);
        await this.#audit(db, caller, "role.deleted", id, { name: current.name });
        return { id };
      }),
    );
  }

  // ---- members -------------------------------------------------------------------------------

  async listMembers(caller: Caller): Promise<Member[]> {
    return this.store.run(async (db) => {
      const ws = await this.#id.getWorkspace(db);
      const members = await this.#team.listMembers(db, caller.workspaceId);
      return members.map((m) => ({ ...m, isOwner: m.id === ws?.ownerUserId }));
    });
  }

  async setMemberRoles(
    caller: Caller,
    userId: string,
    roleIds: readonly string[],
  ): Promise<Member> {
    const unique = [...new Set(roleIds)];
    const member = await this.store.tx(async (db) => {
      const { actor, target } = await this.#memberContext(db, caller, userId);
      const granted = await this.#team.getRoles(db, caller.workspaceId, unique);
      if (granted.length !== unique.length) throw notFound("Role");
      // Roles being removed must be manageable too.
      const currentIds = await this.#team.memberRoleIds(db, caller.workspaceId, userId);
      const removed = await this.#team.getRoles(
        db,
        caller.workspaceId,
        currentIds.filter((id) => !unique.includes(id)),
      );
      forbid(checkMemberChange(actor, target, [...granted, ...removed].map(asGranted)));
      await this.#team.setMemberRoles(db, caller.workspaceId, userId, unique);
      await this.#audit(db, caller, "member.roles_changed", userId, { roleIds: unique });
      const user = await this.#id.getUser(db, caller.workspaceId, userId);
      return {
        id: userId,
        displayName: user!.displayName,
        isOwner: false,
        roleIds: unique,
        createdAt: user!.createdAt,
      };
    });
    this.events?.emit("team.changed", caller.workspaceId, { change: "members" });
    return member;
  }

  async removeMember(caller: Caller, userId: string): Promise<{ id: string }> {
    await this.store.tx(async (db) => {
      const { actor, target } = await this.#memberContext(db, caller, userId);
      forbid(checkMemberChange(actor, target));
      await this.#team.removeMember(db, caller.workspaceId, userId, this.#now());
      await this.#audit(db, caller, "member.removed", userId, {});
    });
    this.accessTokens.revokeUser(userId);
    this.events?.emit("team.changed", caller.workspaceId, { change: "members" });
    return { id: userId };
  }

  // ---- invites -------------------------------------------------------------------------------

  async createInvite(
    caller: Caller,
    input: { roleIds: readonly string[]; expiresInHours: number },
  ) {
    const roleIds = [...new Set(input.roleIds)];
    const code = generateShortCode();
    return this.#changed(
      caller,
      "invites",
      this.store.tx(async (db) => {
        const actor = await this.#actor(db, caller);
        const roles = await this.#team.getRoles(db, caller.workspaceId, roleIds);
        if (roles.length !== roleIds.length) throw notFound("Role");
        // An invitee is a new, role-less member: the inviter may only hand out roles below them.
        forbid(
          checkMemberChange(
            { ...actor, userId: caller.userId },
            { userId: "", isOwner: false, rolePositions: [] },
            roles.map(asGranted),
          ),
        );
        const now = this.#now();
        const invite = {
          id: uuidv7(),
          workspaceId: caller.workspaceId,
          codeHash: hashSecret(code),
          roleIds,
          createdByUserId: caller.userId,
          createdAt: now,
          expiresAt: now + input.expiresInHours * HOUR_MS,
        };
        await this.#team.insertInvite(db, invite);
        await this.#audit(db, caller, "invite.created", invite.id, { roleIds });
        const { codeHash: _codeHash, workspaceId: _ws, ...visible } = invite;
        return { ...visible, code };
      }),
    );
  }

  async listInvites(caller: Caller) {
    return this.store.run((db) =>
      this.#team.listPendingInvites(db, caller.workspaceId, this.#now()),
    );
  }

  async revokeInvite(caller: Caller, id: string): Promise<{ id: string }> {
    await this.store.tx(async (db) => {
      if (!(await this.#team.revokeInvite(db, caller.workspaceId, id, this.#now()))) {
        throw notFound("Pending invite");
      }
      await this.#audit(db, caller, "invite.revoked", id, {});
    });
    this.events?.emit("team.changed", caller.workspaceId, { change: "invites" });
    return { id };
  }

  // ---- devices -------------------------------------------------------------------------------

  async listDevices(caller: Caller, all: boolean) {
    const canSeeAll = (caller.permissions & Permission.MANAGE_MEMBERS) !== 0n;
    if (all && !canSeeAll) {
      throw new ORPCError("FORBIDDEN", { message: "Missing permission" });
    }
    const rows = await this.store.run((db) =>
      this.#team.listDevices(db, caller.workspaceId, all ? undefined : caller.userId),
    );
    return rows.map((d) => ({ ...d, current: d.id === caller.deviceId }));
  }

  async revokeDevice(caller: Caller, deviceId: string): Promise<{ id: string }> {
    await this.store.tx(async (db) => {
      const device = await this.#team.getDevice(db, caller.workspaceId, deviceId);
      if (!device || device.revokedAt !== null) throw notFound("Device");
      if (device.userId !== caller.userId) {
        if ((caller.permissions & Permission.MANAGE_MEMBERS) === 0n) throw notFound("Device");
        const { actor, target } = await this.#memberContext(db, caller, device.userId);
        forbid(checkMemberChange(actor, target));
      }
      await this.#id.revokeDevice(db, caller.workspaceId, deviceId, this.#now());
      await this.#audit(db, caller, "device.revoked", deviceId, { userId: device.userId });
    });
    this.accessTokens.revokeDevice(deviceId);
    this.events?.emit("team.changed", caller.workspaceId, { change: "devices" });
    return { id: deviceId };
  }

  // ---- audit ---------------------------------------------------------------------------------

  async listAudit(caller: Caller, opts: { limit: number; before?: string }) {
    const rows = await this.store.run((db) => this.#team.listAudit(db, caller.workspaceId, opts));
    return rows.map(({ workspaceId: _ws, ...event }) => event);
  }

  // ---- helpers -------------------------------------------------------------------------------

  async #actor(db: Db, caller: Caller): Promise<Actor> {
    const roleIds = await this.#team.memberRoleIds(db, caller.workspaceId, caller.userId);
    const roles = await this.#team.getRoles(db, caller.workspaceId, roleIds);
    return {
      isOwner: caller.isOwner,
      permissions: caller.permissions,
      rolePositions: roles.map((r) => r.position),
    };
  }

  async #memberContext(db: Db, caller: Caller, userId: string) {
    const user = await this.#id.getUser(db, caller.workspaceId, userId);
    if (!user || user.disabledAt !== null) throw notFound("Member");
    const ws = await this.#id.getWorkspace(db);
    const roleIds = await this.#team.memberRoleIds(db, caller.workspaceId, userId);
    const roles = await this.#team.getRoles(db, caller.workspaceId, roleIds);
    return {
      actor: { ...(await this.#actor(db, caller)), userId: caller.userId },
      target: {
        userId,
        isOwner: ws?.ownerUserId === userId,
        rolePositions: roles.map((r) => r.position),
      },
    };
  }

  async #role(db: Db, workspaceId: string, id: string): Promise<RoleRow> {
    const [role] = await this.#team.getRoles(db, workspaceId, [id]);
    if (!role) throw notFound("Role");
    return role;
  }

  async #nameMustBeFree(db: Db, workspaceId: string, name: string): Promise<void> {
    const roles = await this.#team.listRoles(db, workspaceId);
    if (roles.some((r) => r.name.toLowerCase() === name.toLowerCase())) {
      throw new ORPCError("CONFLICT", { message: `A role named "${name}" already exists` });
    }
  }

  async #audit(
    db: Db,
    caller: Caller,
    action: string,
    target: string,
    metadata: Record<string, unknown>,
  ) {
    await this.#id.appendAudit(db, {
      id: uuidv7(),
      workspaceId: caller.workspaceId,
      actorUserId: caller.userId,
      actorDeviceId: caller.deviceId,
      action,
      target,
      metadata,
      at: this.#now(),
    });
  }
}
