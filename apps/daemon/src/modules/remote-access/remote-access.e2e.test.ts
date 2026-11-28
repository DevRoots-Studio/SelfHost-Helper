import net from "node:net";
import { ORPCError } from "@orpc/server";
import { inviteLinkUrl, parseInviteLink, type SessionOutput } from "@selfhost/contracts";
import { PinMismatchError, createRemoteDaemonClient } from "@selfhost/client-sdk/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((r) => server.close(r));
  return port;
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    if (error instanceof PinMismatchError) return error.code;
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof PinMismatchError) return cause.code;
    throw error;
  }
}

describe("remote access (end to end)", () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;

  beforeAll(async () => {
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
  }, 60_000);

  afterAll(async () => {
    await daemon.close();
  });

  it("is off by default, and the owner turns it on", async () => {
    const local = daemon.client(owner.accessToken);
    expect(await local.remoteAccess.get()).toMatchObject({ enabled: false, listening: false });

    const port = await freePort();
    const on = await local.remoteAccess.update({ enabled: true, host: "127.0.0.1", port });
    expect(on).toMatchObject({ enabled: true, listening: true, port, error: null });
    expect(on.fingerprint).toMatch(/^SHA256:/);

    // Over HTTPS, pinned to the fingerprint: the same API as the pipe.
    const remote = createRemoteDaemonClient(`https://127.0.0.1:${port}`, on.fingerprint, {
      headers: () => ({ authorization: `Bearer ${owner.accessToken}` }),
    });
    expect(await remote.remoteAccess.get()).toMatchObject({ enabled: true });
    // Remote requests are never "local", whatever else the daemon listens on.
    expect(
      await codeOf(
        createRemoteDaemonClient(`https://127.0.0.1:${port}`, on.fingerprint).auth.setupStatus(),
      ),
    ).toBe("FORBIDDEN");

    // A different key is refused before anything is sent.
    const wrong = createRemoteDaemonClient(
      `https://127.0.0.1:${port}`,
      "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      { headers: () => ({ authorization: `Bearer ${owner.accessToken}` }) },
    );
    expect(await codeOf(wrong.remoteAccess.get())).toBe("PIN_MISMATCH");

    // An invite link carries everything a new member needs to join from another machine.
    const roles = await local.roles.list();
    const invite = await local.invites.create({
      roleIds: [roles.find((r) => r.name === "Developer")!.id],
      address: `127.0.0.1:${port}`,
    });
    const link = parseInviteLink(invite.link!)!;
    expect(link).toEqual({
      code: invite.code,
      address: `127.0.0.1:${port}`,
      fingerprint: on.fingerprint,
    });
    const joining = createRemoteDaemonClient(inviteLinkUrl(link), link.fingerprint);
    const member = await joining.invites.redeem({
      code: link.code,
      displayName: "Remote Dev",
      device,
    });
    const asMember = createRemoteDaemonClient(inviteLinkUrl(link), link.fingerprint, {
      headers: () => ({ authorization: `Bearer ${member.accessToken}` }),
    });
    expect((await asMember.members.list()).map((m) => m.displayName)).toContain("Remote Dev");

    const off = await local.remoteAccess.update({ enabled: false });
    expect(off).toMatchObject({ enabled: false, listening: false });
    expect(off.fingerprint).toBe(on.fingerprint);
    // Without remote access there is nowhere to connect to: no link.
    expect((await local.invites.create({ roleIds: [] })).link).toBeNull();
  });

  it("explains a port that's taken", async () => {
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", r));
    const { port } = blocker.address() as net.AddressInfo;
    const local = daemon.client(owner.accessToken);
    const result = await local.remoteAccess.update({ enabled: true, host: "127.0.0.1", port });
    expect(result).toMatchObject({
      listening: false,
      error: `Port ${port} is already in use. Pick another port.`,
    });
    await local.remoteAccess.update({ enabled: false });
    await new Promise((r) => blocker.close(r));
  });
});
