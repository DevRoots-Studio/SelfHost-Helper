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

  it("rejects a wrong setup code", async () => {
    expect(
      await codeOf(
        daemon.client().auth.redeemSetup({ code: "AAAA-BBBB-CCCC", displayName: "Eve", device }),
      ),
    ).toBe("UNAUTHORIZED");
  });
});
