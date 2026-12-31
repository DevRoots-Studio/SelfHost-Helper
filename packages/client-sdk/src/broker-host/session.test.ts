import type { DaemonClient } from "../daemon/client.js";
import { describe, expect, it, vi } from "vitest";
import { DaemonSession, SessionRevokedError } from "./session.js";

const unauthorized = () => Object.assign(new Error("Sign in required"), { code: "UNAUTHORIZED" });

/** A fake daemon: issues numbered tokens, counts refreshes, can revoke the device. */
function fakeDaemon() {
  const state = { refreshes: 0, revoked: false, validAccess: new Set<string>(), now: 0 };
  const createClient = (accessToken?: string) =>
    ({
      auth: {
        refresh: vi.fn(async ({ refreshToken }: { refreshToken: string }) => {
          await new Promise((r) => setTimeout(r, 5));
          if (state.revoked) throw unauthorized();
          state.refreshes++;
          const access = `sha_${state.refreshes}`;
          state.validAccess.add(access);
          return {
            workspaceId: "w",
            userId: "u",
            deviceId: "d",
            accessToken: access,
            accessTokenExpiresAt: state.now + 600_000,
            refreshToken: `${refreshToken}+`,
            refreshTokenExpiresAt: 0,
          };
        }),
        whoami: async () => {
          if (!accessToken || !state.validAccess.has(accessToken)) throw unauthorized();
          return { token: accessToken };
        },
      },
    }) as unknown as DaemonClient;
  return { state, createClient };
}

const whoami = (c: DaemonClient) => c.auth.whoami() as unknown as Promise<{ token: string }>;

describe("DaemonSession", () => {
  it("refreshes once for concurrent callers and persists the rotated token", async () => {
    const daemon = fakeDaemon();
    const rotated: string[] = [];
    const session = new DaemonSession("shr_0", {
      createClient: daemon.createClient,
      onRotate: (t) => void rotated.push(t),
      now: () => daemon.state.now,
    });
    const results = await Promise.all([1, 2, 3].map(() => session.call(whoami)));
    expect(results.map((r) => r.token)).toEqual(["sha_1", "sha_1", "sha_1"]);
    expect(daemon.state.refreshes).toBe(1);
    expect(rotated).toEqual(["shr_0+"]);
  });

  it("stores the rotated token before using the new access token", async () => {
    const daemon = fakeDaemon();
    const order: string[] = [];
    const session = new DaemonSession("shr_0", {
      createClient: daemon.createClient,
      onRotate: async () => {
        await new Promise((r) => setTimeout(r, 10));
        order.push("stored");
      },
      now: () => daemon.state.now,
    });
    await session.call(async (client) => {
      order.push("used");
      return whoami(client);
    });
    expect(order).toEqual(["stored", "used"]);
  });

  it("reuses a valid access token and refreshes shortly before it expires", async () => {
    const daemon = fakeDaemon();
    const session = new DaemonSession("shr_0", {
      createClient: daemon.createClient,
      onRotate: () => {},
      now: () => daemon.state.now,
    });
    await session.call(whoami);
    await session.call(whoami);
    expect(daemon.state.refreshes).toBe(1);
    daemon.state.now += 600_000 - 30_000;
    await session.call(whoami);
    expect(daemon.state.refreshes).toBe(2);
  });

  it("retries once with a fresh token when the daemon forgot the old one (restart)", async () => {
    const daemon = fakeDaemon();
    const session = new DaemonSession("shr_0", {
      createClient: daemon.createClient,
      onRotate: () => {},
      now: () => daemon.state.now,
    });
    await session.call(whoami);
    daemon.state.validAccess.clear(); // daemon restarted
    expect((await session.call(whoami)).token).toBe("sha_2");
  });

  it("reports a revoked device distinctly", async () => {
    const daemon = fakeDaemon();
    daemon.state.revoked = true;
    const session = new DaemonSession("shr_0", {
      createClient: daemon.createClient,
      onRotate: () => {},
    });
    await expect(session.call(whoami)).rejects.toBeInstanceOf(SessionRevokedError);
    // A failed refresh does not wedge the session.
    daemon.state.revoked = false;
    await expect(session.call(whoami)).resolves.toBeDefined();
  });

  it("uses the tokens of a fresh pairing without refreshing", async () => {
    const daemon = fakeDaemon();
    daemon.state.validAccess.add("sha_paired");
    const session = new DaemonSession("shr_0", {
      createClient: daemon.createClient,
      onRotate: () => {},
      now: () => daemon.state.now,
    });
    session.seed({
      workspaceId: "w",
      userId: "u",
      deviceId: "d",
      accessToken: "sha_paired",
      accessTokenExpiresAt: 600_000,
      refreshToken: "shr_p",
      refreshTokenExpiresAt: 0,
    });
    expect((await session.call(whoami)).token).toBe("sha_paired");
    expect(daemon.state.refreshes).toBe(0);
  });
});
