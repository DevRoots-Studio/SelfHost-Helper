import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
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

/** Create a fake `cloudflared` script that reports a quick URL and registered connection. */
function makeFakeCloudflared(dir: string): string {
  if (process.platform === "win32") {
    const file = path.join(dir, "fake-cloudflared.cmd");
    fs.writeFileSync(
      file,
      [
        "@echo off",
        'if "%1"=="--version" (echo cloudflared version 2026.1.0 & exit /b 0)',
        'echo started>>"%~dp0starts.txt"',
        "echo https://fake-engine-test.trycloudflare.com",
        "echo INF Registered tunnel connection connIndex=0",
        "ping -n 30 127.0.0.1 >nul",
      ].join("\r\n"),
    );
    return file;
  }
  const file = path.join(dir, "fake-cloudflared.sh");
  fs.writeFileSync(
    file,
    [
      "#!/bin/sh",
      'if [ "$1" = "--version" ]; then echo "cloudflared version 2026.1.0"; exit 0; fi',
      'echo started >> "$(dirname "$0")/starts.txt"',
      'echo "https://fake-engine-test.trycloudflare.com"',
      'echo "INF Registered tunnel connection connIndex=0"',
      "sleep 30",
    ].join("\n"),
    { mode: 0o755 },
  );
  return file;
}

function httpsRequest(opts: {
  port: number;
  hostHeader: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: "127.0.0.1",
        port: opts.port,
        method: opts.method,
        path: opts.path,
        rejectUnauthorized: false,
        headers: { host: opts.hostHeader, ...opts.headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(opts.body);
  });
}

async function waitFor<T>(
  fn: () => Promise<T>,
  predicate: (value: T) => boolean,
  ms = 10_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  let last: T;
  while (Date.now() < deadline) {
    last = await fn();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 100));
  }
  return last!;
}

describe("remote access (end to end)", () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let fakeDir: string;
  let prevCloudflared: string | undefined;

  beforeAll(async () => {
    fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), "shh-remote-test-"));
    prevCloudflared = process.env.SELFHOST_CLOUDFLARED;
    process.env.SELFHOST_CLOUDFLARED = makeFakeCloudflared(fakeDir);
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
  }, 60_000);

  afterAll(async () => {
    await daemon.close();
    if (prevCloudflared === undefined) delete process.env.SELFHOST_CLOUDFLARED;
    else process.env.SELFHOST_CLOUDFLARED = prevCloudflared;
    fs.rmSync(fakeDir, { recursive: true, force: true });
  });

  it("is off by default, and the owner turns it on", async () => {
    const local = daemon.client(owner.accessToken);
    expect(await local.remoteAccess.get()).toMatchObject({
      enabled: false,
      listening: false,
      tunnel: { mode: "off", state: "off" },
    });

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
    expect(invite.transport).toBe("direct");
    expect(invite.webLink).toBeNull();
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
    expect(await local.invites.create({ roleIds: [] })).toMatchObject({
      link: null,
      webLink: null,
      transport: null,
    });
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

  it("exposes the engine over a quick tunnel and generates clickable internet invites", async () => {
    const local = daemon.client(owner.accessToken);
    await local.remoteAccess.startTunnel({ mode: "quick", autoStart: false });

    const ready = await waitFor(
      () => local.remoteAccess.get(),
      (r) => r.tunnel.state === "online" && r.tunnel.apiUrl !== null,
    );
    expect(ready.enabled).toBe(false);
    expect(ready.tunnel).toMatchObject({
      mode: "quick",
      state: "online",
      apiUrl: "https://fake-engine-test.trycloudflare.com",
      joinUrl: "https://fake-engine-test.trycloudflare.com",
      hooksUrl: "https://fake-engine-test.trycloudflare.com",
      statusUrl: "https://fake-engine-test.trycloudflare.com",
    });

    const invite = await local.invites.create({ roleIds: [] });
    expect(invite.transport).toBe("tunnel");
    expect(invite.link).toBe(
      `selfhost://join?code=${invite.code}&address=fake-engine-test.trycloudflare.com`,
    );
    expect(invite.webLink).toBe(
      `https://fake-engine-test.trycloudflare.com/join?code=${invite.code}&address=fake-engine-test.trycloudflare.com`,
    );
    expect(parseInviteLink(invite.webLink!)).toEqual({
      code: invite.code,
      address: "fake-engine-test.trycloudflare.com",
    });

    const stopped = await local.remoteAccess.stopTunnel();
    expect(stopped.tunnel.state).toBe("off");
  }, 20_000);

  it("isolates purpose-built subdomains and serves join and status pages", async () => {
    const local = daemon.client(owner.accessToken);
    await local.remoteAccess.startTunnel({
      mode: "token",
      token: "eyJhIjoiZmFrZS10b2tlbi1mb3ItdGVzdGluZy1vbmx5In0=",
      baseDomain: "shh.example.com",
      autoStart: false,
    });

    const ready = await waitFor(
      () => local.remoteAccess.get(),
      (r) => r.tunnel.state === "online",
    );
    expect(ready.tunnel.subdomains).toMatchObject({
      baseDomain: "shh.example.com",
      api: "api.shh.example.com",
      join: "join.shh.example.com",
      hooks: "hooks.shh.example.com",
      status: "status.shh.example.com",
      appsBase: "apps.shh.example.com",
      appsPattern: "*.apps.shh.example.com",
    });
    expect(ready.tunnel.apiUrl).toBe("https://api.shh.example.com");
    expect(ready.tunnel.joinUrl).toBe("https://join.shh.example.com");
    expect(ready.tunnel.hooksUrl).toBe("https://hooks.shh.example.com");
    expect(ready.tunnel.statusUrl).toBe("https://status.shh.example.com");

    const originPort = Number(new URL(ready.tunnel.originUrl!).port);

    // Invites target api.<domain> and hand out clickable https://join.<domain>/join?... URLs.
    const invite = await local.invites.create({ roleIds: [] });
    expect(invite.transport).toBe("tunnel");
    expect(invite.link).toBe(`selfhost://join?code=${invite.code}&address=api.shh.example.com`);
    expect(invite.webLink).toBe(
      `https://join.shh.example.com/join?code=${invite.code}&address=api.shh.example.com`,
    );

    // Explicit `:443` matching the tunnel origin keeps CA-verified tunnel transport (no pin).
    const explicitPortInvite = await local.invites.create({
      roleIds: [],
      address: "api.shh.example.com:443",
    });
    expect(explicitPortInvite.transport).toBe("tunnel");
    expect(explicitPortInvite.link).toBe(
      `selfhost://join?code=${explicitPortInvite.code}&address=api.shh.example.com`,
    );
    expect(explicitPortInvite.webLink).toBe(
      `https://join.shh.example.com/join?code=${explicitPortInvite.code}&address=api.shh.example.com`,
    );

    // join.<domain> serves the invite handoff HTML page and blocks API routes.
    const joinRes = await httpsRequest({
      port: originPort,
      hostHeader: "join.shh.example.com",
      method: "GET",
      path: `/join?code=${invite.code}&address=api.shh.example.com`,
    });
    expect(joinRes.status).toBe(200);
    expect(joinRes.headers["cache-control"]).toBe("no-store");
    expect(joinRes.body).toContain("Open in SelfHost Helper");
    expect(joinRes.body).toContain("api.shh.example.com");

    // Its address is only a link's word: the page never vouches for another engine's.
    for (const query of [
      `code=${invite.code}&address=evil.example.net`,
      `code=${invite.code}&address=evil.example.net:7443&fingerprint=${encodeURIComponent(
        "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      )}`,
      // This engine's key is public, so it proves nothing about the address next to it.
      `code=${invite.code}&address=evil.example.net:7443&fingerprint=${encodeURIComponent(
        (await local.remoteAccess.get()).fingerprint!,
      )}`,
    ]) {
      const elsewhere = await httpsRequest({
        port: originPort,
        hostHeader: "join.shh.example.com",
        method: "GET",
        path: `/join?${query}`,
      });
      expect(elsewhere.status).toBe(400);
      expect(elsewhere.body).toContain("for this workspace");
      expect(elsewhere.body).not.toContain("evil.example.net");
    }
    const customAddress = await local.invites.create({ roleIds: [], address: "my.example.org" });
    expect(customAddress.link).toContain("address=my.example.org");
    expect(customAddress.webLink).toBeNull();

    // Wrong codes only slow down who sent them, though everyone comes through cloudflared.
    const redeem = (from: string, host = "api.shh.example.com") =>
      httpsRequest({
        port: originPort,
        hostHeader: host,
        method: "POST",
        path: "/invites/redeem",
        headers: { "content-type": "application/json", "cf-connecting-ip": from },
        body: JSON.stringify({ code: "AAAA-BBBB-CCCC", displayName: "Eve", device }),
      });
    for (let i = 0; i < 10; i++) expect((await redeem("203.0.113.7")).status).toBe(401);
    expect((await redeem("203.0.113.7")).status).toBe(429);
    expect((await redeem("203.0.113.8")).status).toBe(401);
    // A request that didn't come for the tunnel's hosts can't pick its own address.
    for (let i = 0; i < 10; i++) await redeem(`198.51.100.${i}`, "127.0.0.1");
    expect((await redeem("198.51.100.99", "127.0.0.1")).status).toBe(429);

    const joinBlocked = await httpsRequest({
      port: originPort,
      hostHeader: "join.shh.example.com",
      method: "GET",
      path: "/system/hello",
    });
    expect(joinBlocked.status).toBe(404);

    // status.<domain> serves public status JSON and blocks API routes.
    const statusRes = await httpsRequest({
      port: originPort,
      hostHeader: "status.shh.example.com",
      method: "GET",
      path: "/",
    });
    expect(statusRes.status).toBe(200);
    expect(JSON.parse(statusRes.body)).toMatchObject({
      status: "ok",
      product: "selfhost-helper",
    });

    const statusBlocked = await httpsRequest({
      port: originPort,
      hostHeader: "status.shh.example.com",
      method: "GET",
      path: "/system/hello",
    });
    expect(statusBlocked.status).toBe(404);

    // hooks.<domain> reaches /hooks/* and blocks API routes.
    const hooksAllowed = await httpsRequest({
      port: originPort,
      hostHeader: "hooks.shh.example.com",
      method: "POST",
      path: "/hooks/nonexistent",
    });
    expect(hooksAllowed.status).toBe(404);
    expect(hooksAllowed.body).toContain("No webhook at this address");

    const hooksBlocked = await httpsRequest({
      port: originPort,
      hostHeader: "hooks.shh.example.com",
      method: "GET",
      path: "/system/hello",
    });
    expect(hooksBlocked.status).toBe(404);
    expect(hooksBlocked.body).toContain("only accepts Git webhooks");

    // api.<domain> serves API calls and blocks /hooks/* and /join.
    const apiRes = await httpsRequest({
      port: originPort,
      hostHeader: "api.shh.example.com",
      method: "GET",
      path: "/system/hello",
    });
    expect(apiRes.status).toBe(200);

    const apiBlocksJoin = await httpsRequest({
      port: originPort,
      hostHeader: "api.shh.example.com",
      method: "GET",
      path: "/join",
    });
    expect(apiBlocksJoin.status).toBe(404);

    // Updating subdomain prefixes, exact overrides, wildcard apps, and regex pattern works live
    // without stopping the tunnel or re-entering the tunnel token.
    const starts = () =>
      fs.readFileSync(path.join(fakeDir, "starts.txt"), "utf8").trim().split("\n").length;
    const startsBefore = starts();
    const updated = await local.remoteAccess.updateSubdomains({
      baseDomain: "*.workspace1.example.com",
      prefixes: { api: "engine", join: "invite" },
      overrides: { hooks: "wh.custom.io" },
      appHostPattern: "/^[a-z0-9-]+\\.workspace1\\.example\\.com$/",
    });
    expect(updated.tunnel.state).toBe("online");
    expect(updated.tunnel.subdomains).toMatchObject({
      baseDomain: "workspace1.example.com",
      api: "engine.workspace1.example.com",
      join: "invite.workspace1.example.com",
      hooks: "wh.custom.io",
      status: "status.workspace1.example.com",
      appsBase: "workspace1.example.com",
      appsPattern: "*.workspace1.example.com",
      appHostPattern: "/^[a-z0-9-]+\\.workspace1\\.example\\.com$/",
      overrides: { hooks: "wh.custom.io" },
    });

    // cloudflared only reads the hosts it routes when it starts: it's restarted with the new ones.
    const config = path.join(daemon.config.dataDir, "tools", "cloudflared", "engine-tunnel.yml");
    await waitFor(
      async () => starts(),
      (n) => n > startsBefore,
    );
    expect(starts()).toBe(startsBefore + 1);
    const routed = fs.readFileSync(config, "utf8");
    expect(routed).toContain("hostname: engine.workspace1.example.com");
    expect(routed).toContain("hostname: wh.custom.io");
    expect(routed).not.toContain("api.shh.example.com");
    await waitFor(
      () => local.remoteAccess.get(),
      (r) => r.tunnel.state === "online",
    );

    // Host isolation enforces the live-updated exact override at once.
    const overriddenHooksBlocked = await httpsRequest({
      port: originPort,
      hostHeader: "wh.custom.io",
      method: "GET",
      path: "/system/hello",
    });
    expect(overriddenHooksBlocked.status).toBe(404);
    expect(overriddenHooksBlocked.body).toContain("only accepts Git webhooks");

    // Read-only workspace domain summary is exposed via remoteAccess.subdomains.
    const summary = await local.remoteAccess.subdomains();
    expect(summary).toMatchObject({
      tunnelMode: "token",
      tunnelState: "online",
      subdomains: {
        baseDomain: "workspace1.example.com",
        appsPattern: "*.workspace1.example.com",
        appHostPattern: "/^[a-z0-9-]+\\.workspace1\\.example\\.com$/",
      },
    });

    // Clearing an override restores the prefix-based subdomain.
    const cleared = await local.remoteAccess.updateSubdomains({
      baseDomain: "workspace1.example.com",
      overrides: { hooks: null },
      appHostPattern: null,
    });
    expect(cleared.tunnel.subdomains?.hooks).toBe("hooks.workspace1.example.com");
    expect(cleared.tunnel.subdomains?.appHostPattern).toBeNull();

    // Without a domain the tunnel would be online with nothing kept apart.
    expect(await codeOf(local.remoteAccess.updateSubdomains({ baseDomain: null }))).toBe(
      "CONFLICT",
    );

    // Changes made at the same time don't undo each other.
    await Promise.all([
      local.remoteAccess.startTunnel({ mode: "token", autoStart: true }),
      local.remoteAccess.updateSubdomains({ baseDomain: "both.example.com" }),
    ]);
    expect((await local.remoteAccess.get()).tunnel).toMatchObject({
      autoStart: true,
      subdomains: { baseDomain: "both.example.com" },
    });

    const removed = await local.remoteAccess.removeTunnel();
    expect(removed.tunnel).toMatchObject({
      mode: "off",
      configured: false,
      state: "off",
      subdomains: null,
    });
  }, 20_000);
});
