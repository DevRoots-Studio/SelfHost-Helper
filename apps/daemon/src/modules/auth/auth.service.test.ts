import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ALL_PERMISSIONS, OWNER_SETUP_CODE_FILE, serializePermissions } from "@selfhost/contracts";
import { createStore, openDatabase, type Store } from "@selfhost/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACCESS_TOKEN_TTL_MS } from "./access-tokens.js";
import { AuthService, REFRESH_TOKEN_TTL_MS } from "./auth.service.js";

const device = { name: "Laptop", platform: "win32" };

describe("AuthService", () => {
  let dataDir: string;
  let store: Store;
  let now: number;
  let auth: AuthService;

  const makeService = () => new AuthService(store, { dataDir, now: () => now });

  beforeEach(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-auth-"));
    store = createStore(await openDatabase({ dialect: "sqlite", file: ":memory:" }));
    now = 1_000_000;
    auth = makeService();
    await auth.init();
  });

  afterEach(async () => {
    await store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const codeFile = () => path.join(dataDir, OWNER_SETUP_CODE_FILE);
  const redeemOwner = () =>
    auth.redeemSetup({ code: auth.setupStatus().setupCode!, displayName: "Ada", device });

  describe("owner setup", () => {
    it("issues a setup code and writes it to the data dir", () => {
      const { ownerClaimed, setupCode } = auth.setupStatus();
      expect(ownerClaimed).toBe(false);
      expect(setupCode).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
      expect(fs.readFileSync(codeFile(), "utf8").trim()).toBe(setupCode);
    });

    it("replaces the code on every start until an owner exists", async () => {
      const first = auth.setupStatus().setupCode!;
      const restarted = makeService();
      await restarted.init();
      const second = restarted.setupStatus().setupCode!;
      expect(second).not.toBe(first);
      await expect(
        restarted.redeemSetup({ code: first, displayName: "Old", device }),
      ).rejects.toThrow(/setup code/);
    });

    it("makes the redeemer the owner and pairs their device", async () => {
      const session = await redeemOwner();
      expect(auth.setupStatus()).toEqual({ ownerClaimed: true, setupCode: null });
      expect(fs.existsSync(codeFile())).toBe(false);

      const principal = auth.authenticate(session.accessToken);
      expect(principal).toEqual({
        workspaceId: session.workspaceId,
        userId: session.userId,
        deviceId: session.deviceId,
      });
      const me = await auth.whoami(principal!);
      expect(me).toMatchObject({ displayName: "Ada", isOwner: true });
      expect(me.permissions).toBe(serializePermissions(ALL_PERMISSIONS));
    });

    it("accepts a code only once", async () => {
      const code = auth.setupStatus().setupCode!;
      await auth.redeemSetup({ code, displayName: "Ada", device });
      await expect(auth.redeemSetup({ code, displayName: "Eve", device })).rejects.toThrow(
        /setup code/,
      );
    });

    it("rejects a wrong code", async () => {
      await expect(
        auth.redeemSetup({ code: "AAAA-BBBB-CCCC", displayName: "Eve", device }),
      ).rejects.toThrow(/setup code/);
      expect(auth.setupStatus().ownerClaimed).toBe(false);
    });

    it("does not issue a new code once owned", async () => {
      await redeemOwner();
      const restarted = makeService();
      await restarted.init();
      expect(restarted.setupStatus()).toEqual({ ownerClaimed: true, setupCode: null });
      expect(fs.existsSync(codeFile())).toBe(false);
    });

    it("records the claim in the audit log", async () => {
      await redeemOwner();
      const events = await store.run((db) => db.select().from(store.t.auditEvents));
      expect(events.map((e) => e.action)).toEqual(["workspace.owner_claimed"]);
    });
  });

  describe("refresh", () => {
    it("rotates the refresh token and issues a new access token", async () => {
      const first = await redeemOwner();
      const second = await auth.refresh(first.refreshToken);
      expect(second.refreshToken).not.toBe(first.refreshToken);
      expect(second.accessToken).not.toBe(first.accessToken);
      expect(auth.authenticate(second.accessToken)?.deviceId).toBe(first.deviceId);
      // The rotated token keeps working in a chain.
      await expect(auth.refresh(second.refreshToken)).resolves.toBeDefined();
    });

    it("revokes the device when an old refresh token is reused", async () => {
      const first = await redeemOwner();
      const second = await auth.refresh(first.refreshToken);

      await expect(auth.refresh(first.refreshToken)).rejects.toThrow("Session expired or revoked");
      // The thief's copy is dead, and so is the legitimate chain: re-pairing is required.
      expect(auth.authenticate(second.accessToken)).toBeUndefined();
      await expect(auth.refresh(second.refreshToken)).rejects.toThrow("Session expired or revoked");

      const events = await store.run((db) => db.select().from(store.t.auditEvents));
      expect(events.map((e) => e.action)).toContain("device.revoked");
    });

    it("lets only one of two concurrent refreshes win, and treats the other as reuse", async () => {
      const first = await redeemOwner();
      const results = await Promise.allSettled([
        auth.refresh(first.refreshToken),
        auth.refresh(first.refreshToken),
      ]);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    });

    it("rejects unknown and expired refresh tokens", async () => {
      const first = await redeemOwner();
      await expect(auth.refresh("shr_nope")).rejects.toThrow("Session expired or revoked");
      now += REFRESH_TOKEN_TTL_MS;
      await expect(auth.refresh(first.refreshToken)).rejects.toThrow("Session expired or revoked");
    });
  });

  it("expires access tokens", async () => {
    const session = await redeemOwner();
    now += ACCESS_TOKEN_TTL_MS;
    expect(auth.authenticate(session.accessToken)).toBeUndefined();
  });
});
