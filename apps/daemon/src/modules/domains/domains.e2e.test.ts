import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-domains-e2e-"));
const plan = (ports: Plan["ports"]): Plan => ({
  detector: "custom",
  confidence: 1,
  install: [],
  build: [],
  start: { command: "node", args: ["server.js"] },
  workdir: ".",
  ports,
  env: [],
  notes: [],
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

describe("domains (end to end)", { timeout: 120_000 }, () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let viewer: SessionOutput;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);
  const folder = (name: string) => {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "server.js"), "");
    return dir;
  };

  beforeAll(async () => {
    // Caddy can't be downloaded here: the failure must be reported, not hidden.
    process.env.SELFHOST_CADDY_MIRROR = "http://127.0.0.1:9";
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
    const roles = await as(owner).roles.list();
    const invite = await as(owner).invites.create({
      roleIds: [roles.find((r) => r.name === "Viewer")!.id],
      expiresInHours: 1,
    });
    viewer = await daemon.client().invites.redeem({ code: invite.code, displayName: "V", device });
  }, 60_000);

  afterAll(async () => {
    await daemon.close();
    delete process.env.SELFHOST_CADDY_MIRROR;
    // Windows holds a stopped app's files for a moment: retry instead of failing on EPERM.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("adds, refuses, shows and removes an app's domains", async () => {
    const web = await as(owner).projects.create({
      name: "Web",
      path: folder("web"),
      plan: plan([{ name: "web", protocol: "http" }]),
      deploy: false,
    });
    const worker = await as(owner).projects.create({
      name: "Worker",
      path: folder("worker"),
      plan: plan([]),
      deploy: false,
    });
    const webId = web.services[0]!.id;
    expect(await codeOf(as(owner).domains.add({ id: webId, hostname: "not a domain" }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await codeOf(
        as(owner).domains.add({ id: worker.services[0]!.id, hostname: "w.example.com" }),
      ),
    ).toBe("PRECONDITION_FAILED");
    expect(await codeOf(as(viewer).domains.add({ id: webId, hostname: "v.example.com" }))).toBe(
      "FORBIDDEN",
    );

    const added = await as(owner).domains.add({ id: webId, hostname: "https://App.Example.com/" });
    expect(added).toMatchObject({ hostname: "app.example.com", serviceId: webId });
    expect(await codeOf(as(owner).domains.add({ id: webId, hostname: "app.example.com" }))).toBe(
      "CONFLICT",
    );

    // Caddy couldn't be downloaded: the domain says so.
    let listed = await as(owner).domains.list({ id: webId });
    for (let i = 0; i < 50 && listed[0]?.state !== "error"; i++) {
      await new Promise((r) => setTimeout(r, 200));
      listed = await as(owner).domains.list({ id: webId });
    }
    expect(listed).toEqual([
      expect.objectContaining({
        hostname: "app.example.com",
        state: "error",
        message: expect.stringMatching(/Caddy/),
      }),
    ]);
    expect((await as(owner).domains.settings()).caddy.state).toBe("failed");

    await as(owner).domains.remove({ id: webId, domainId: added.id });
    expect(await as(owner).domains.list({ id: webId })).toEqual([]);
    expect((await as(owner).domains.settings()).caddy.state).toBe("off");

    // A removed app takes its domains with it.
    await as(owner).domains.add({ id: webId, hostname: "gone.example.com" });
    await as(owner).projects.delete({ id: web.id });
    for (let i = 0; i < 50; i++) {
      const again = await as(owner).projects.create({
        name: "Web 2",
        path: folder(`web2-${i}`),
        plan: plan([{ name: "web", protocol: "http" }]),
        deploy: false,
      });
      expect(
        await codeOf(
          as(owner).domains.add({ id: again.services[0]!.id, hostname: "gone.example.com" }),
        ),
      ).toBe("OK");
      break;
    }
  });

  it("keeps the ports and email in the workspace settings", async () => {
    expect(await codeOf(as(viewer).domains.settings())).toBe("FORBIDDEN");
    const saved = await as(owner).domains.setSettings({
      httpPort: 8080,
      httpsPort: 8443,
      email: "me@example.com",
    });
    expect(saved.settings).toEqual({ httpPort: 8080, httpsPort: 8443, email: "me@example.com" });
    expect((await as(owner).domains.settings()).settings.httpsPort).toBe(8443);
  });
});
