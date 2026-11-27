import { and, desc, eq, gt, inArray, isNull, lt } from "drizzle-orm";
import type { Db, Tables } from "../core/store.js";

export interface RoleRow {
  id: string;
  workspaceId: string;
  name: string;
  color: string | null;
  position: number;
  /** Decimal bitfield (ADR-0009). */
  permissions: string;
  createdAt: number;
}

/**
 * Team queries: roles, members, invites, devices, audit log. All are scoped by workspace id
 * (11-data-and-persistence); callers choose `store.run` or `store.tx`.
 */
export function teamQueries(t: Tables) {
  return {
    // ---- roles -------------------------------------------------------------------------------
    async listRoles(db: Db, workspaceId: string): Promise<RoleRow[]> {
      return db
        .select()
        .from(t.roles)
        .where(eq(t.roles.workspaceId, workspaceId))
        .orderBy(desc(t.roles.position));
    },

    async getRoles(db: Db, workspaceId: string, ids: readonly string[]): Promise<RoleRow[]> {
      if (ids.length === 0) return [];
      return db
        .select()
        .from(t.roles)
        .where(and(eq(t.roles.workspaceId, workspaceId), inArray(t.roles.id, [...ids])));
    },

    async insertRole(db: Db, role: RoleRow) {
      await db.insert(t.roles).values(role);
    },

    async updateRole(
      db: Db,
      workspaceId: string,
      id: string,
      patch: Partial<Pick<RoleRow, "name" | "color" | "position" | "permissions">>,
    ) {
      await db
        .update(t.roles)
        .set(patch)
        .where(and(eq(t.roles.workspaceId, workspaceId), eq(t.roles.id, id)));
    },

    /** Deletes the role and every assignment of it. */
    async deleteRole(db: Db, workspaceId: string, id: string) {
      await db
        .delete(t.memberRoles)
        .where(and(eq(t.memberRoles.workspaceId, workspaceId), eq(t.memberRoles.roleId, id)));
      await db.delete(t.roles).where(and(eq(t.roles.workspaceId, workspaceId), eq(t.roles.id, id)));
    },

    // ---- members -----------------------------------------------------------------------------
    /** Active members with their role ids. */
    async listMembers(db: Db, workspaceId: string) {
      const users = await db
        .select()
        .from(t.users)
        .where(and(eq(t.users.workspaceId, workspaceId), isNull(t.users.disabledAt)))
        .orderBy(t.users.createdAt);
      const links = await db
        .select()
        .from(t.memberRoles)
        .where(eq(t.memberRoles.workspaceId, workspaceId));
      return users.map((u) => ({
        id: u.id,
        displayName: u.displayName,
        createdAt: u.createdAt,
        roleIds: links.filter((l) => l.userId === u.id).map((l) => l.roleId),
      }));
    },

    async memberRoleIds(db: Db, workspaceId: string, userId: string): Promise<string[]> {
      const rows = await db
        .select({ roleId: t.memberRoles.roleId })
        .from(t.memberRoles)
        .where(and(eq(t.memberRoles.workspaceId, workspaceId), eq(t.memberRoles.userId, userId)));
      return rows.map((r) => r.roleId);
    },

    async setMemberRoles(db: Db, workspaceId: string, userId: string, roleIds: readonly string[]) {
      await db
        .delete(t.memberRoles)
        .where(and(eq(t.memberRoles.workspaceId, workspaceId), eq(t.memberRoles.userId, userId)));
      if (roleIds.length) {
        await db
          .insert(t.memberRoles)
          .values(roleIds.map((roleId) => ({ workspaceId, userId, roleId })));
      }
    },

    /** Removes a member: disables the user, drops their roles and revokes their devices. */
    async removeMember(db: Db, workspaceId: string, userId: string, at: number) {
      await db
        .update(t.users)
        .set({ disabledAt: at })
        .where(and(eq(t.users.workspaceId, workspaceId), eq(t.users.id, userId)));
      await db
        .delete(t.memberRoles)
        .where(and(eq(t.memberRoles.workspaceId, workspaceId), eq(t.memberRoles.userId, userId)));
      await db
        .update(t.devices)
        .set({ revokedAt: at })
        .where(
          and(
            eq(t.devices.workspaceId, workspaceId),
            eq(t.devices.userId, userId),
            isNull(t.devices.revokedAt),
          ),
        );
    },

    // ---- invites -----------------------------------------------------------------------------
    async insertInvite(
      db: Db,
      invite: {
        id: string;
        workspaceId: string;
        codeHash: string;
        roleIds: string[];
        createdByUserId: string;
        createdAt: number;
        expiresAt: number;
      },
    ) {
      await db.insert(t.invites).values(invite);
    },

    async listPendingInvites(db: Db, workspaceId: string, now: number) {
      return db
        .select({
          id: t.invites.id,
          roleIds: t.invites.roleIds,
          createdByUserId: t.invites.createdByUserId,
          createdAt: t.invites.createdAt,
          expiresAt: t.invites.expiresAt,
        })
        .from(t.invites)
        .where(
          and(
            eq(t.invites.workspaceId, workspaceId),
            isNull(t.invites.redeemedAt),
            isNull(t.invites.revokedAt),
            gt(t.invites.expiresAt, now),
          ),
        )
        .orderBy(desc(t.invites.createdAt));
    },

    /**
     * Atomically redeems a pending invite: one conditional UPDATE, so a code works once.
     * Returns the invite's workspace and roles, or undefined.
     */
    async claimInvite(db: Db, args: { codeHash: string; userId: string; now: number }) {
      const rows = await db
        .update(t.invites)
        .set({ redeemedAt: args.now, redeemedByUserId: args.userId })
        .where(
          and(
            eq(t.invites.codeHash, args.codeHash),
            isNull(t.invites.redeemedAt),
            isNull(t.invites.revokedAt),
            gt(t.invites.expiresAt, args.now),
          ),
        )
        .returning({
          id: t.invites.id,
          workspaceId: t.invites.workspaceId,
          roleIds: t.invites.roleIds,
        });
      return rows[0];
    },

    async revokeInvite(db: Db, workspaceId: string, id: string, at: number) {
      const rows = await db
        .update(t.invites)
        .set({ revokedAt: at })
        .where(
          and(
            eq(t.invites.workspaceId, workspaceId),
            eq(t.invites.id, id),
            isNull(t.invites.redeemedAt),
            isNull(t.invites.revokedAt),
          ),
        )
        .returning({ id: t.invites.id });
      return rows.length === 1;
    },

    // ---- devices -----------------------------------------------------------------------------
    async listDevices(db: Db, workspaceId: string, userId?: string) {
      return db
        .select({
          id: t.devices.id,
          userId: t.devices.userId,
          name: t.devices.name,
          platform: t.devices.platform,
          createdAt: t.devices.createdAt,
          lastSeenAt: t.devices.lastSeenAt,
        })
        .from(t.devices)
        .where(
          and(
            eq(t.devices.workspaceId, workspaceId),
            isNull(t.devices.revokedAt),
            userId ? eq(t.devices.userId, userId) : undefined,
          ),
        )
        .orderBy(t.devices.createdAt);
    },

    async getDevice(db: Db, workspaceId: string, deviceId: string) {
      const [row] = await db
        .select()
        .from(t.devices)
        .where(and(eq(t.devices.workspaceId, workspaceId), eq(t.devices.id, deviceId)))
        .limit(1);
      return row;
    },

    // ---- audit -------------------------------------------------------------------------------
    /** Newest first; pass the last event's id as `before` to page back. */
    async listAudit(db: Db, workspaceId: string, opts: { limit: number; before?: string }) {
      return db
        .select()
        .from(t.auditEvents)
        .where(
          and(
            eq(t.auditEvents.workspaceId, workspaceId),
            // UUIDv7 ids sort by time (ADR-0024), so they make a stable cursor.
            opts.before ? lt(t.auditEvents.id, opts.before) : undefined,
          ),
        )
        .orderBy(desc(t.auditEvents.id))
        .limit(opts.limit);
    },
  };
}

export type TeamQueries = ReturnType<typeof teamQueries>;
