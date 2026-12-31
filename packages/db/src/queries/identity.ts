import { and, eq, gt, isNull, lt } from "drizzle-orm";
import type { Db, Tables } from "../core/store.js";

/**
 * Identity queries (ADR-0008). Every function takes the executor so callers decide whether it
 * runs inside a transaction (`store.tx`) or not (`store.run`). Secrets are only ever stored hashed.
 */
export function identityQueries(t: Tables) {
  return {
    /** The daemon's workspace (1 daemon = 1 workspace, ADR-0003). */
    async getWorkspace(db: Db) {
      const [row] = await db.select().from(t.workspaces).limit(1);
      return row;
    },

    async createWorkspace(db: Db, ws: { id: string; name: string; createdAt: number }) {
      await db.insert(t.workspaces).values(ws);
    },

    /** Replace the workspace settings (callers merge: read, change, write in one transaction). */
    async setWorkspaceSettings(db: Db, workspaceId: string, settings: Record<string, unknown>) {
      await db.update(t.workspaces).set({ settings }).where(eq(t.workspaces.id, workspaceId));
    },

    async setSetupCodeHash(db: Db, workspaceId: string, hash: string | null) {
      await db
        .update(t.workspaces)
        .set({ setupCodeHash: hash })
        .where(and(eq(t.workspaces.id, workspaceId), isNull(t.workspaces.ownerUserId)));
    },

    /**
     * Atomically makes `userId` the owner if `setupCodeHash` is the current, unclaimed code.
     * The single conditional UPDATE is the gate: two concurrent redemptions cannot both win.
     */
    async claimOwnership(db: Db, args: { setupCodeHash: string; userId: string }) {
      const rows = await db
        .update(t.workspaces)
        .set({ ownerUserId: args.userId, setupCodeHash: null })
        .where(
          and(eq(t.workspaces.setupCodeHash, args.setupCodeHash), isNull(t.workspaces.ownerUserId)),
        )
        .returning({ id: t.workspaces.id });
      return rows[0]?.id;
    },

    async insertUser(
      db: Db,
      user: { id: string; workspaceId: string; displayName: string; createdAt: number },
    ) {
      await db.insert(t.users).values(user);
    },

    async insertDevice(
      db: Db,
      device: {
        id: string;
        workspaceId: string;
        userId: string;
        name: string;
        platform: string;
        createdAt: number;
      },
    ) {
      await db.insert(t.devices).values(device);
    },

    async insertRefreshToken(
      db: Db,
      token: {
        id: string;
        workspaceId: string;
        deviceId: string;
        tokenHash: string;
        createdAt: number;
        expiresAt: number;
      },
    ) {
      await db.insert(t.refreshTokens).values(token);
    },

    /** A refresh token with the state of its device and user, or undefined if unknown. */
    async findRefreshToken(db: Db, tokenHash: string) {
      const [row] = await db
        .select({
          id: t.refreshTokens.id,
          workspaceId: t.refreshTokens.workspaceId,
          deviceId: t.refreshTokens.deviceId,
          expiresAt: t.refreshTokens.expiresAt,
          rotatedAt: t.refreshTokens.rotatedAt,
          userId: t.devices.userId,
          deviceRevokedAt: t.devices.revokedAt,
          userDisabledAt: t.users.disabledAt,
        })
        .from(t.refreshTokens)
        .innerJoin(
          t.devices,
          and(
            eq(t.devices.id, t.refreshTokens.deviceId),
            eq(t.devices.workspaceId, t.refreshTokens.workspaceId),
          ),
        )
        .innerJoin(
          t.users,
          and(eq(t.users.id, t.devices.userId), eq(t.users.workspaceId, t.devices.workspaceId)),
        )
        .where(eq(t.refreshTokens.tokenHash, tokenHash))
        .limit(1);
      return row;
    },

    /**
     * Mark a device's refresh tokens from before `tokenId` as used: the client has shown it holds
     * that one, so an older copy coming back is a reuse (ADR-0008). Tokens that already expired
     * are left alone. Ids are UUIDv7, so they sort by when they were made.
     */
    async markRotatedBefore(
      db: Db,
      token: { id: string; workspaceId: string; deviceId: string },
      at: number,
    ) {
      await db
        .update(t.refreshTokens)
        .set({ rotatedAt: at })
        .where(
          and(
            eq(t.refreshTokens.workspaceId, token.workspaceId),
            eq(t.refreshTokens.deviceId, token.deviceId),
            lt(t.refreshTokens.id, token.id),
            isNull(t.refreshTokens.rotatedAt),
            gt(t.refreshTokens.expiresAt, at),
          ),
        );
    },

    /**
     * Expire the unused refresh tokens issued after `tokenId`, returning their ids: that token
     * came back, so the client never received its successors.
     */
    async expireRefreshTokensAfter(
      db: Db,
      token: { id: string; workspaceId: string; deviceId: string },
      at: number,
    ) {
      const rows = await db
        .update(t.refreshTokens)
        .set({ expiresAt: at })
        .where(
          and(
            eq(t.refreshTokens.workspaceId, token.workspaceId),
            eq(t.refreshTokens.deviceId, token.deviceId),
            gt(t.refreshTokens.id, token.id),
            isNull(t.refreshTokens.rotatedAt),
          ),
        )
        .returning({ id: t.refreshTokens.id });
      return rows.map((r) => r.id);
    },

    /**
     * Hold a refresh token for the rest of the transaction, if it can still be used: a second
     * refresh with the same token waits here, then sees what the first one did.
     */
    async claimRefreshToken(db: Db, token: { id: string; workspaceId: string }, now: number) {
      const rows = await db
        .update(t.refreshTokens)
        .set({ rotatedAt: null })
        .where(
          and(
            eq(t.refreshTokens.workspaceId, token.workspaceId),
            eq(t.refreshTokens.id, token.id),
            isNull(t.refreshTokens.rotatedAt),
            gt(t.refreshTokens.expiresAt, now),
          ),
        )
        .returning({ id: t.refreshTokens.id });
      return rows.length > 0;
    },

    async touchDevice(db: Db, workspaceId: string, deviceId: string, at: number) {
      await db
        .update(t.devices)
        .set({ lastSeenAt: at })
        .where(and(eq(t.devices.workspaceId, workspaceId), eq(t.devices.id, deviceId)));
    },

    /**
     * End a device's unused refresh tokens by expiring them (not marking them used: a copy that
     * comes back later is then just expired, not a theft that revokes the device).
     */
    async expireRefreshTokens(db: Db, workspaceId: string, deviceId: string, at: number) {
      await db
        .update(t.refreshTokens)
        .set({ expiresAt: at })
        .where(
          and(
            eq(t.refreshTokens.workspaceId, workspaceId),
            eq(t.refreshTokens.deviceId, deviceId),
            isNull(t.refreshTokens.rotatedAt),
          ),
        );
    },

    async revokeDevice(db: Db, workspaceId: string, deviceId: string, at: number) {
      await db
        .update(t.devices)
        .set({ revokedAt: at })
        .where(
          and(
            eq(t.devices.workspaceId, workspaceId),
            eq(t.devices.id, deviceId),
            isNull(t.devices.revokedAt),
          ),
        );
    },

    async getUser(db: Db, workspaceId: string, userId: string) {
      const [row] = await db
        .select()
        .from(t.users)
        .where(and(eq(t.users.workspaceId, workspaceId), eq(t.users.id, userId)))
        .limit(1);
      return row;
    },

    /** Permission bitfields (decimal strings, ADR-0009) of every role the member holds. */
    async memberRolePermissions(db: Db, workspaceId: string, userId: string) {
      const rows = await db
        .select({ permissions: t.roles.permissions })
        .from(t.memberRoles)
        .innerJoin(
          t.roles,
          and(
            eq(t.roles.id, t.memberRoles.roleId),
            eq(t.roles.workspaceId, t.memberRoles.workspaceId),
          ),
        )
        .where(and(eq(t.memberRoles.workspaceId, workspaceId), eq(t.memberRoles.userId, userId)));
      return rows.map((r) => r.permissions);
    },

    async appendAudit(
      db: Db,
      event: {
        id: string;
        workspaceId: string;
        actorUserId?: string | null;
        actorDeviceId?: string | null;
        action: string;
        target?: string | null;
        metadata?: Record<string, unknown>;
        at: number;
      },
    ) {
      await db.insert(t.auditEvents).values(event);
    },
  };
}

export type IdentityQueries = ReturnType<typeof identityQueries>;
