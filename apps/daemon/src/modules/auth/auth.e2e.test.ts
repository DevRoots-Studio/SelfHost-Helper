import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import { OWNER_SETUP_CODE_FILE } from "@selfhost/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

describe("auth over the local pipe", () => {
  let daemon: TestDaemon;
  beforeEach(async () => {
    daemon = await startTestDaemon("pipe");
  });
  afterEach(() => daemon.close());

  it("pairs the owner with the setup code and serves whoami", async () => {
    const status = await daemon.client().auth.setupStatus();
    expect(status.ownerClaimed).toBe(false);
    expect(status.setupCode).toBe(
      fs.readFileSync(path.join(daemon.config.dataDir, OWNER_SETUP_CODE_FILE), "utf8").trim(),
    );

    const session = await daemon.client().auth.redeemSetup({
      code: status.setupCode!.toLowerCase(),
      displayName: "Ada",
      device,
    });
    const me = await daemon.client(session.accessToken).auth.whoami();
    expect(me).toMatchObject({
      displayName: "Ada",
      isOwner: true,
      deviceId: session.deviceId,
      // Named after the engine's computer when it's first set up.
      workspaceName: os.hostname(),
    });

    const refreshed = await daemon.client().auth.refresh({ refreshToken: session.refreshToken });
    expect((await daemon.client(refreshed.accessToken).auth.whoami()).userId).toBe(session.userId);
    expect(await daemon.client().auth.setupStatus()).toEqual({
      ownerClaimed: true,
      setupCode: null,
    });
  });

  it("signs the owner back in on this computer when the app lost its token", async () => {
    expect(await codeOf(daemon.client().auth.signInLocally({ device }))).toBe("UNAUTHORIZED");
    const { setupCode } = await daemon.client().auth.setupStatus();
    const first = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Ada", device });

    // The same device again: same identity, a working token, and the lost one only expires.
    const again = await daemon.client().auth.signInLocally({ deviceId: first.deviceId, device });
    expect(again).toMatchObject({ userId: first.userId, deviceId: first.deviceId });
    expect((await daemon.client(again.accessToken).auth.whoami()).isOwner).toBe(true);
    expect(await codeOf(daemon.client().auth.refresh({ refreshToken: first.refreshToken }))).toBe(
      "UNAUTHORIZED",
    );
    // Not taken for a stolen copy: the device isn't revoked, its new token still works.
    const next = await daemon.client().auth.refresh({ refreshToken: again.refreshToken });
    expect(next.deviceId).toBe(first.deviceId);

    // A revoked device stays signed out; without a device the owner gets a new one.
    await daemon.client(next.accessToken).devices.revoke({ id: first.deviceId });
    expect(
      await codeOf(daemon.client().auth.signInLocally({ deviceId: first.deviceId, device })),
    ).toBe("UNAUTHORIZED");
    const fresh = await daemon.client().auth.signInLocally({ device });
    expect(fresh.deviceId).not.toBe(first.deviceId);
    expect(fresh.userId).toBe(first.userId);
    const devices = await daemon.client(fresh.accessToken).devices.list({});
    expect(devices.map((d) => d.id)).toEqual([fresh.deviceId]);
    const audit = await daemon.client(fresh.accessToken).audit.list({ limit: 10 });
    expect(audit.map((e) => e.action)).toContain("device.signed_in_locally");
  });

  it("requires a valid access token for authenticated procedures", async () => {
    expect(await codeOf(daemon.client().auth.whoami())).toBe("UNAUTHORIZED");
    expect(await codeOf(daemon.client("sha_forged").auth.whoami())).toBe("UNAUTHORIZED");
  });

  it("validates input before touching the database", async () => {
    expect(
      await codeOf(daemon.client().auth.redeemSetup({ code: "nope", displayName: "Eve", device })),
    ).toBe("BAD_REQUEST");
  });
});

describe("auth over TCP (network)", () => {
  let daemon: TestDaemon;
  beforeEach(async () => {
    daemon = await startTestDaemon("tcp");
  });
  afterEach(() => daemon.close());

  it("never reveals the setup code off the local pipe", async () => {
    expect(await codeOf(daemon.client().auth.setupStatus())).toBe("FORBIDDEN");
  });

  it("never signs anyone in without a token off the local pipe", async () => {
    expect(await codeOf(daemon.client().auth.signInLocally({ device }))).toBe("FORBIDDEN");
  });

  it("rejects a wrong setup code", async () => {
    expect(
      await codeOf(
        daemon.client().auth.redeemSetup({ code: "AAAA-BBBB-CCCC", displayName: "Eve", device }),
      ),
    ).toBe("UNAUTHORIZED");
  });

  it("turns an address away after ten wrong codes, whatever it sends next", async () => {
    const guess = () =>
      codeOf(
        daemon.client().auth.redeemSetup({ code: "AAAA-BBBB-CCCC", displayName: "Eve", device }),
      );
    for (let i = 0; i < 10; i++) expect(await guess()).toBe("UNAUTHORIZED");
    expect(await guess()).toBe("TOO_MANY_REQUESTS");
    // Other calls still work for that address.
    expect((await daemon.client().system.hello()).apiVersion).toBeTruthy();
  });
});
