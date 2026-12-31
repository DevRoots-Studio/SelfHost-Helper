import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import {
  OWNER_SETUP_CODE_FILE,
  parsePermissions,
  serializePermissions,
  type SessionOutput,
  type WhoAmIOutput,
} from "@selfhost/contracts";
import {
  identityQueries,
  teamQueries,
  uuidv7,
  uuidv7After,
  type Db,
  type IdentityQueries,
  type Store,
  type TeamQueries,
} from "@selfhost/db";
import { DEFAULT_ROLES, basePermissions, defaultRolePermissions } from "@selfhost/domain";
import type { EventBus } from "../../core/events/event-bus.js";
import { AccessTokens, type IssueOptions, type Principal } from "./access-tokens.js";
import { generateShortCode, generateToken, hashSecret } from "./secrets.js";

export const REFRESH_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export interface AuthServiceOptions {
  dataDir: string;
  now?: () => number;
  log?: (message: string) => void;
  events?: EventBus;
}

export interface DeviceInfo {
  name: string;
  platform: string;
}

/** Every refresh failure looks the same to the caller, so it learns nothing about why. */
const invalidSession = () =>
  new ORPCError("UNAUTHORIZED", { message: "Session expired or revoked" });

/**
 * Device pairing and sessions (ADR-0008, 07-identity-and-permissions).
 */
export class AuthService {
  readonly #q: IdentityQueries;
  readonly #team: TeamQueries;
  readonly #now: () => number;
  readonly #log: (message: string) => void;
  readonly #codeFile: string;
  readonly #events: EventBus | undefined;
  readonly accessTokens: AccessTokens;
  /** Plain setup code while no owner exists; only ever shown locally. */
  #setupCode: string | null = null;
  #workspaceId: string | undefined;
  /** Used-up refresh tokens still being marked as such; `refresh` waits for them. */
  #marking: Promise<void> = Promise.resolve();
  /** Per device, the newest refresh token whose pair was used and that isn't written down yet. */
  readonly #used = new Map<string, { id: string; workspaceId: string; deviceId: string }>();

  constructor(
    private readonly store: Store,
    options: AuthServiceOptions,
  ) {
    this.#q = identityQueries(store.t);
    this.#team = teamQueries(store.t);
    this.#now = options.now ?? Date.now;
    this.#log = options.log ?? (() => {});
    this.#codeFile = path.join(options.dataDir, OWNER_SETUP_CODE_FILE);
    this.#events = options.events;
    this.accessTokens = new AccessTokens(this.#now);
  }

  get workspaceId(): string {
    if (!this.#workspaceId) throw new Error("AuthService.init() has not run");
    return this.#workspaceId;
  }

  /**
   * Ensure the workspace exists; while it has no owner, issue a fresh one-time setup code
   * (each start replaces the previous one) and publish it to the console and the data dir.
   */
  async init(): Promise<void> {
    let ws = await this.store.run((db) => this.#q.getWorkspace(db));
    if (!ws) {
      const created = { id: uuidv7(), name: os.hostname(), createdAt: this.#now() };
      await this.store.tx(async (db) => {
        await this.#q.createWorkspace(db, created);
        for (const role of DEFAULT_ROLES) {
          await this.#team.insertRole(db, {
            id: uuidv7(),
            workspaceId: created.id,
            name: role.name,
            color: role.color,
            position: role.position,
            permissions: serializePermissions(defaultRolePermissions(role)),
            createdAt: created.createdAt,
          });
        }
      });
      ws = await this.store.run((db) => this.#q.getWorkspace(db));
    }
    this.#workspaceId = ws!.id;

    if (ws!.ownerUserId) {
      this.#removeCodeFile();
      return;
    }
    const code = generateShortCode();
    await this.store.run((db) => this.#q.setSetupCodeHash(db, ws!.id, hashSecret(code)));
    this.#setupCode = code;
    fs.mkdirSync(path.dirname(this.#codeFile), { recursive: true });
    fs.writeFileSync(this.#codeFile, `${code}\n`, { mode: 0o600 });
    this.#log(`No owner yet. Owner setup code: ${code} (also shown by "selfhost pair")`);
  }

  setupStatus(): { ownerClaimed: boolean; setupCode: string | null } {
    return { ownerClaimed: this.#setupCode === null, setupCode: this.#setupCode };
  }

  async redeemSetup(input: {
    code: string;
    displayName: string;
    device: DeviceInfo;
  }): Promise<SessionOutput> {
    const now = this.#now();
    const userId = uuidv7();
    const deviceId = uuidv7();
    const refreshToken = generateToken("refresh");

    const workspaceId = await this.store.tx(async (db) => {
      const claimed = await this.#q.claimOwnership(db, {
        setupCodeHash: hashSecret(input.code),
        userId,
      });
      if (!claimed) return undefined;
      await this.#pairNewUser(db, {
        workspaceId: claimed,
        userId,
        deviceId,
        displayName: input.displayName,
        device: input.device,
        refreshToken,
        now,
        action: "workspace.owner_claimed",
        metadata: { device: input.device.name },
      });
      return claimed;
    });

    if (!workspaceId) {
      throw new ORPCError("UNAUTHORIZED", { message: "Invalid or already used setup code" });
    }
    this.#setupCode = null;
    this.#removeCodeFile();
    this.#log(`Owner "${input.displayName}" paired device "${input.device.name}"`);
    return this.#session({ workspaceId, userId, deviceId }, refreshToken, now);
  }

  /** Join the workspace with an invite: creates the member with the invite's roles (ADR-0008). */
  async redeemInvite(input: {
    code: string;
    displayName: string;
    device: DeviceInfo;
  }): Promise<SessionOutput> {
    const now = this.#now();
    const userId = uuidv7();
    const deviceId = uuidv7();
    const refreshToken = generateToken("refresh");

    const workspaceId = await this.store.tx(async (db) => {
      const invite = await this.#team.claimInvite(db, {
        codeHash: hashSecret(input.code),
        userId,
        now,
      });
      if (!invite) return undefined;
      // Roles deleted since the invite was created are simply not granted.
      const roles = await this.#team.getRoles(db, invite.workspaceId, invite.roleIds);
      await this.#pairNewUser(db, {
        workspaceId: invite.workspaceId,
        userId,
        deviceId,
        displayName: input.displayName,
        device: input.device,
        refreshToken,
        now,
        action: "member.joined",
        metadata: { inviteId: invite.id, device: input.device.name },
      });
      await this.#team.setMemberRoles(
        db,
        invite.workspaceId,
        userId,
        roles.map((r) => r.id),
      );
      return invite.workspaceId;
    });

    if (!workspaceId) {
      throw new ORPCError("UNAUTHORIZED", {
        message:
          "This invite doesn't work anymore: it was already used, revoked, or it expired. Ask for a new link.",
      });
    }
    this.#log(`"${input.displayName}" joined with an invite on device "${input.device.name}"`);
    this.#events?.emit("team.changed", workspaceId, { change: "members" });
    this.#events?.emit("team.changed", workspaceId, { change: "invites" });
    return this.#session({ workspaceId, userId, deviceId }, refreshToken, now);
  }

  async #pairNewUser(
    db: Db,
    args: {
      workspaceId: string;
      userId: string;
      deviceId: string;
      displayName: string;
      device: DeviceInfo;
      refreshToken: string;
      now: number;
      action: string;
      metadata: Record<string, unknown>;
    },
  ): Promise<void> {
    const { workspaceId, userId, deviceId, now } = args;
    await this.#q.insertUser(db, {
      id: userId,
      workspaceId,
      displayName: args.displayName,
      createdAt: now,
    });
    await this.#q.insertDevice(db, {
      id: deviceId,
      workspaceId,
      userId,
      name: args.device.name,
      platform: args.device.platform,
      createdAt: now,
    });
    await this.#q.insertRefreshToken(db, {
      id: uuidv7(),
      workspaceId,
      deviceId,
      tokenHash: hashSecret(args.refreshToken),
      createdAt: now,
      expiresAt: now + REFRESH_TOKEN_TTL_MS,
    });
    await this.#q.appendAudit(db, {
      id: uuidv7(),
      workspaceId,
      actorUserId: userId,
      actorDeviceId: deviceId,
      action: args.action,
      target: userId,
      metadata: args.metadata,
      at: now,
    });
  }

  /**
   * The local pipe only reaches this computer's own user, who can read the engine's data anyway
   * (ADR-0039). The owner's device keeps its identity when it can; its old tokens expire.
   */
  async signInLocally(input: { deviceId?: string; device: DeviceInfo }): Promise<SessionOutput> {
    const now = this.#now();
    const refreshToken = generateToken("refresh");
    const result = await this.store.tx(async (db) => {
      const ws = await this.#q.getWorkspace(db);
      const ownerId = ws?.ownerUserId;
      if (!ws || !ownerId) return undefined;
      const owner = await this.#q.getUser(db, ws.id, ownerId);
      if (!owner || owner.disabledAt !== null) return undefined;
      const known = input.deviceId
        ? await this.#team.getDevice(db, ws.id, input.deviceId)
        : undefined;
      // A revoked device stays signed out, and only the owner's devices sign in this way.
      if (known && (known.revokedAt !== null || known.userId !== ownerId))
        return "refused" as const;
      const reuse = known !== undefined;
      const deviceId = known?.id ?? uuidv7();
      if (reuse) {
        await this.#q.expireRefreshTokens(db, ws.id, deviceId, now);
      } else {
        await this.#q.insertDevice(db, {
          id: deviceId,
          workspaceId: ws.id,
          userId: ownerId,
          name: input.device.name,
          platform: input.device.platform,
          createdAt: now,
        });
      }
      await this.#q.insertRefreshToken(db, {
        id: uuidv7(),
        workspaceId: ws.id,
        deviceId,
        tokenHash: hashSecret(refreshToken),
        createdAt: now,
        expiresAt: now + REFRESH_TOKEN_TTL_MS,
      });
      await this.#q.touchDevice(db, ws.id, deviceId, now);
      await this.#q.appendAudit(db, {
        id: uuidv7(),
        workspaceId: ws.id,
        actorUserId: ownerId,
        actorDeviceId: deviceId,
        action: "device.signed_in_locally",
        target: deviceId,
        metadata: { device: input.device.name, newDevice: !reuse },
        at: now,
      });
      return { workspaceId: ws.id, userId: ownerId, deviceId, newDevice: !reuse };
    });
    if (!result) {
      throw new ORPCError("UNAUTHORIZED", { message: "This engine has no owner to sign in as" });
    }
    if (result === "refused") {
      throw new ORPCError("UNAUTHORIZED", { message: "This device was signed out of the engine" });
    }
    if (result.newDevice)
      this.#events?.emit("team.changed", result.workspaceId, { change: "members" });
    this.#log(`The owner signed in again on this computer (device "${input.device.name}")`);
    return this.#session(result, refreshToken, now);
  }

  /**
   * Trade a refresh token for the next one (ADR-0008). The old token only counts as used once the
   * client has shown it received the new pair, by using either half. Until then it may come again:
   * on a phone or behind a tunnel the answer is easily lost, and that isn't theft. A copy used
   * after that still revokes the device.
   */
  async refresh(refreshToken: string): Promise<SessionOutput> {
    await this.#markUsed();
    const now = this.#now();
    const token = await this.store.run((db) =>
      this.#q.findRefreshToken(db, hashSecret(refreshToken)),
    );
    if (!token) throw invalidSession();

    if (token.rotatedAt !== null) {
      // An already-used token came back: someone has a copy. Cut the device off (ADR-0008).
      await this.#revokeForReuse(token.workspaceId, token.userId, token.deviceId, now);
      throw invalidSession();
    }
    if (token.expiresAt <= now || token.deviceRevokedAt !== null || token.userDisabledAt !== null) {
      throw invalidSession();
    }

    const next = generateToken("refresh");
    const nextId = uuidv7After(token.id);
    const undelivered = await this.store.tx(async (db) => {
      // Checked again under the lock: it may have been used up since it was read above.
      if (!(await this.#q.claimRefreshToken(db, token, now))) return null;
      await this.#q.markRotatedBefore(db, token, now);
      const expired = await this.#q.expireRefreshTokensAfter(db, token, now);
      await this.#q.insertRefreshToken(db, {
        id: nextId,
        workspaceId: token.workspaceId,
        deviceId: token.deviceId,
        tokenHash: hashSecret(next),
        createdAt: now,
        expiresAt: now + REFRESH_TOKEN_TTL_MS,
      });
      await this.#q.touchDevice(db, token.workspaceId, token.deviceId, now);
      return expired;
    });
    if (!undelivered) return this.refresh(refreshToken); // which now sees why
    this.accessTokens.revokeIssuedWith(undelivered);
    const { workspaceId, deviceId } = token;
    return this.#session(token, next, now, {
      refreshTokenId: nextId,
      onFirstUse: () => {
        this.#used.set(deviceId, { id: nextId, workspaceId, deviceId });
        this.#markUsed().catch((error: unknown) =>
          this.#log(`Couldn't mark used refresh tokens yet: ${String(error)}`),
        );
      },
    });
  }

  /**
   * Clients used the tokens they were given: the refresh tokens before them are used up. One that
   * couldn't be written stays in `#used`, and no refresh goes ahead until it is.
   */
  #markUsed(): Promise<void> {
    const marked = this.#marking.then(async () => {
      for (const [deviceId, token] of this.#used) {
        await this.store.run((db) => this.#q.markRotatedBefore(db, token, this.#now()));
        if (this.#used.get(deviceId) === token) this.#used.delete(deviceId);
      }
    });
    this.#marking = marked.catch(() => {});
    return marked;
  }

  /** Resolve a bearer access token. */
  authenticate(accessToken: string): Principal | undefined {
    return this.accessTokens.verify(accessToken);
  }

  /** Effective workspace permissions of a principal (ADR-0009). Throws if the user is gone. */
  async permissionsOf(principal: Principal): Promise<{
    isOwner: boolean;
    permissions: bigint;
    displayName: string;
    workspaceName: string;
  }> {
    const [ws, user, roleBits] = await this.store.run(
      async (db) =>
        [
          await this.#q.getWorkspace(db),
          await this.#q.getUser(db, principal.workspaceId, principal.userId),
          await this.#q.memberRolePermissions(db, principal.workspaceId, principal.userId),
        ] as const,
    );
    if (!ws || ws.id !== principal.workspaceId || !user || user.disabledAt !== null)
      throw invalidSession();
    const isOwner = ws.ownerUserId === principal.userId;
    const permissions = basePermissions({
      isOwner,
      rolePermissions: roleBits.map(parsePermissions),
    });
    return { isOwner, permissions, displayName: user.displayName, workspaceName: ws.name };
  }

  async whoami(principal: Principal): Promise<WhoAmIOutput> {
    const { isOwner, permissions, displayName, workspaceName } =
      await this.permissionsOf(principal);
    return {
      ...principal,
      displayName,
      workspaceName,
      isOwner,
      permissions: serializePermissions(permissions),
    };
  }

  async #revokeForReuse(workspaceId: string, userId: string, deviceId: string, now: number) {
    this.accessTokens.revokeDevice(deviceId);
    await this.store.tx(async (db) => {
      await this.#q.revokeDevice(db, workspaceId, deviceId, now);
      await this.#q.appendAudit(db, {
        id: uuidv7(),
        workspaceId,
        actorUserId: userId,
        actorDeviceId: deviceId,
        action: "device.revoked",
        target: deviceId,
        metadata: { reason: "refresh_token_reuse" },
        at: now,
      });
    });
    this.#log(`Device ${deviceId} revoked: a refresh token was used twice`);
  }

  #session(
    principal: Principal,
    refreshToken: string,
    now: number,
    options?: IssueOptions,
  ): SessionOutput {
    const access = this.accessTokens.issue(
      {
        workspaceId: principal.workspaceId,
        userId: principal.userId,
        deviceId: principal.deviceId,
      },
      options,
    );
    return {
      workspaceId: principal.workspaceId,
      userId: principal.userId,
      deviceId: principal.deviceId,
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken,
      refreshTokenExpiresAt: now + REFRESH_TOKEN_TTL_MS,
    };
  }

  #removeCodeFile(): void {
    fs.rmSync(this.#codeFile, { force: true });
  }
}
