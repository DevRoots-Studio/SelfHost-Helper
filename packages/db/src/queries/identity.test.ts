import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { identityQueries, type IdentityQueries } from "./identity.js";
import { uuidv7 } from "../core/ids.js";
import { createStore, type Store } from "../core/store.js";
import { TEST_DIALECTS } from "../testing/dialects.js";

describe.each(TEST_DIALECTS)("identity queries (%s)", (_name, open) => {
  let store: Store;
  let q: IdentityQueries;
  const ws = { id: uuidv7(), name: "Home", createdAt: 1 };

  beforeEach(async () => {
    store = createStore(await open());
    q = identityQueries(store.t);
    await store.run((db) => q.createWorkspace(db, ws));
  });
  afterEach(() => store.close());

  async function seedDevice(prefix = "") {
    const userId = uuidv7();
    const deviceId = uuidv7();
    await store.tx(async (db) => {
      await q.insertUser(db, { id: userId, workspaceId: ws.id, displayName: "Ada", createdAt: 1 });
      await q.insertDevice(db, {
        id: deviceId,
        workspaceId: ws.id,
        userId,
        name: "Laptop",
        platform: "win32",
        createdAt: 1,
      });
      await q.insertRefreshToken(db, {
        id: uuidv7(),
        workspaceId: ws.id,
        deviceId,
        tokenHash: `${prefix}rt1`,
        createdAt: 1,
        expiresAt: 100,
      });
    });
    return { userId, deviceId };
  }

  it("stores workspace settings as JSON", async () => {
    await store.run((db) => q.setWorkspaceSettings(db, ws.id, { remoteAccess: { port: 7443 } }));
    expect((await store.run((db) => q.getWorkspace(db)))?.settings).toEqual({
      remoteAccess: { port: 7443 },
    });
  });

  it("lets exactly one redemption claim the setup code", async () => {
    await store.run((db) => q.setSetupCodeHash(db, ws.id, "code"));
    const results = await Promise.all([
      store.run((db) => q.claimOwnership(db, { setupCodeHash: "code", userId: "a" })),
      store.run((db) => q.claimOwnership(db, { setupCodeHash: "code", userId: "b" })),
    ]);
    expect(results.filter(Boolean)).toEqual([ws.id]);
    const after = await store.run((db) => q.getWorkspace(db));
    expect(after?.setupCodeHash).toBeNull();
    expect(["a", "b"]).toContain(after?.ownerUserId);
  });

  it("rejects a wrong setup code and never re-arms once owned", async () => {
    await store.run((db) => q.setSetupCodeHash(db, ws.id, "code"));
    expect(
      await store.run((db) => q.claimOwnership(db, { setupCodeHash: "nope", userId: "a" })),
    ).toBeUndefined();
    await store.run((db) => q.claimOwnership(db, { setupCodeHash: "code", userId: "a" }));
    await store.run((db) => q.setSetupCodeHash(db, ws.id, "again"));
    expect((await store.run((db) => q.getWorkspace(db)))?.setupCodeHash).toBeNull();
  });

  it("finds a refresh token with its device and user state", async () => {
    const { userId, deviceId } = await seedDevice();
    const found = await store.run((db) => q.findRefreshToken(db, "rt1"));
    expect(found).toMatchObject({
      workspaceId: ws.id,
      deviceId,
      userId,
      expiresAt: 100,
      rotatedAt: null,
      deviceRevokedAt: null,
      userDisabledAt: null,
    });
    expect(await store.run((db) => q.findRefreshToken(db, "unknown"))).toBeUndefined();
  });

  it("marks the refresh tokens before one as used, and expires the ones after it", async () => {
    const { deviceId } = await seedDevice();
    const other = await seedDevice("other-");
    const insert = (tokenHash: string, expiresAt = 100) =>
      store.run((db) =>
        q.insertRefreshToken(db, {
          id: uuidv7(),
          workspaceId: ws.id,
          deviceId,
          tokenHash,
          createdAt: 1,
          expiresAt,
        }),
      );
    await insert("expired", 4);
    await insert("rt2");
    await insert("rt3");
    const find = async (hash: string) => (await store.run((db) => q.findRefreshToken(db, hash)))!;
    const rt2 = await find("rt2");
    const rt3 = await find("rt3");

    expect(await store.run((db) => q.expireRefreshTokensAfter(db, rt2, 5))).toEqual([rt3.id]);
    await store.run((db) => q.markRotatedBefore(db, rt2, 5));

    expect(await find("rt1")).toMatchObject({ rotatedAt: 5, expiresAt: 100 });
    // Expired on purpose, not used: a copy coming back is no theft.
    expect(await find("expired")).toMatchObject({ rotatedAt: null, expiresAt: 4 });
    expect(await find("rt2")).toMatchObject({ rotatedAt: null, expiresAt: 100 });
    expect(await find("rt3")).toMatchObject({ rotatedAt: null, expiresAt: 5 });
    // Another device keeps its own.
    expect(await find("other-rt1")).toMatchObject({
      deviceId: other.deviceId,
      rotatedAt: null,
      expiresAt: 100,
    });
  });

  it("revokes a device", async () => {
    const { deviceId } = await seedDevice();
    await store.run((db) => q.revokeDevice(db, ws.id, deviceId, 9));
    expect((await store.run((db) => q.findRefreshToken(db, "rt1")))?.deviceRevokedAt).toBe(9);
  });

  it("does not see devices of another workspace", async () => {
    const { deviceId } = await seedDevice();
    await store.run((db) => q.revokeDevice(db, "other-workspace", deviceId, 9));
    expect((await store.run((db) => q.findRefreshToken(db, "rt1")))?.deviceRevokedAt).toBeNull();
  });

  it("lists the permissions of a member's roles, scoped to the workspace", async () => {
    const { userId } = await seedDevice();
    const role = (id: string, workspaceId: string, name: string, permissions: string) => ({
      id,
      workspaceId,
      name,
      position: 1,
      permissions,
      createdAt: 1,
    });
    await store.run((db) =>
      db
        .insert(store.t.roles)
        .values([
          role("r1", ws.id, "Viewer", "1"),
          role("r2", ws.id, "Ops", "12"),
          role("r3", "other", "X", "2"),
        ]),
    );
    await store.run((db) =>
      db.insert(store.t.memberRoles).values([
        { workspaceId: ws.id, userId, roleId: "r1" },
        { workspaceId: ws.id, userId, roleId: "r2" },
        // Cross-workspace link must never leak a foreign role in.
        { workspaceId: ws.id, userId, roleId: "r3" },
      ]),
    );
    const perms = await store.run((db) => q.memberRolePermissions(db, ws.id, userId));
    expect(perms.sort()).toEqual(["1", "12"]);
  });

  it("appends audit events", async () => {
    await store.run((db) =>
      q.appendAudit(db, {
        id: uuidv7(),
        workspaceId: ws.id,
        action: "owner.claimed",
        metadata: { via: "setup-code" },
        at: 3,
      }),
    );
    const rows = await store.run((db) => db.select().from(store.t.auditEvents));
    expect(rows).toMatchObject([{ action: "owner.claimed", metadata: { via: "setup-code" } }]);
  });
});
