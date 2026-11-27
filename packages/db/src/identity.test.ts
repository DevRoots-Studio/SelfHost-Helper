import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { identityQueries, type IdentityQueries } from "./identity.js";
import { uuidv7 } from "./ids.js";
import { createStore, type Store } from "./store.js";
import { TEST_DIALECTS } from "./testing.js";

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

  async function seedDevice() {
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
        tokenHash: "rt1",
        createdAt: 1,
        expiresAt: 100,
      });
    });
    return { userId, deviceId };
  }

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

  it("rotates a refresh token only once", async () => {
    await seedDevice();
    const token = await store.run((db) => q.findRefreshToken(db, "rt1"));
    expect(await store.run((db) => q.markRotated(db, token!.id, 5))).toBe(true);
    expect(await store.run((db) => q.markRotated(db, token!.id, 6))).toBe(false);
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
