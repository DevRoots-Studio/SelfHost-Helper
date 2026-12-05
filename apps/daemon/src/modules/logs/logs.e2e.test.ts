import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput } from "@selfhost/contracts";
import { compressSegment } from "@selfhost/supervisor-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

// Real daemon + supervisor + app process; old log segments are planted on disk next to the live one.
const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-logs-e2e-"));

const SERVER = `
const http = require("http");
console.log("token is " + process.env.API_TOKEN);
http.createServer((req, res) => res.end("ok")).listen(process.env.PORT);
`;

const plan: Plan = {
  detector: "node",
  confidence: 0.8,
  runtime: { name: "node", version: process.versions.node, source: "managed" },
  install: [],
  build: [],
  start: { command: "node", args: ["server.js"] },
  workdir: ".",
  ports: [{ name: "web", protocol: "http" }],
  env: [],
  notes: [],
};

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

describe("logs: download and retention (end to end)", () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let viewer: SessionOutput;
  let nobody: SessionOutput;
  let serviceId: string;
  let logDir: string;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);
  const hour = 3_600_000;
  const now = Date.now();

  beforeAll(async () => {
    process.env.SELFHOST_NODE_MIRROR = "http://127.0.0.1:9";
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
    const roles = await as(owner).roles.list();
    const join = async (roleIds: string[], displayName: string) => {
      const invite = await as(owner).invites.create({ roleIds, expiresInHours: 1 });
      return daemon.client().invites.redeem({ code: invite.code, displayName, device });
    };
    viewer = await join([roles.find((r) => r.name === "Viewer")!.id], "Viewer");
    nobody = await join([], "Nobody");

    const root = path.join(tmp, "api");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "server.js"), SERVER);
    const project = await as(owner).projects.create({
      name: "Chatty",
      path: root,
      plan,
      env: [{ key: "API_TOKEN", value: "s3cr3t-value", secret: true }],
    });
    for (let i = 0; i < 150; i++) {
      const p = await as(owner).projects.get({ id: project.id });
      if (p.services[0]?.latestDeployment?.state === "running") break;
      await new Promise((r) => setTimeout(r, 200));
    }
    serviceId = (await as(owner).projects.get({ id: project.id })).services[0]!.id;
    logDir = path.join(daemon.config.dataDir, "logs", serviceId);

    // An old, compressed segment (as the supervisor leaves them), 10 days old.
    const line = (ts: number, text: string) =>
      `${JSON.stringify({ ts, stream: "stdout", text })}\n`;
    fs.writeFileSync(
      path.join(logDir, "20200101-0000.ndjson"),
      line(now - 10 * 24 * hour, "ancient one") + line(now - 10 * 24 * hour + 1, "ancient two"),
    );
    compressSegment(logDir, "20200101-0000.ndjson");
    const old = (now - 10 * 24 * hour) / 1000;
    fs.utimesSync(path.join(logDir, "20200101-0000.ndjson.zst"), old, old);
  }, 120_000);

  afterAll(async () => {
    // Stop the app first: on Windows a running process holds its folder, and the delete fails.
    await as(owner)
      .services.stop({ id: serviceId })
      .catch(() => undefined);
    await daemon.close();
    delete process.env.SELFHOST_NODE_MIRROR;
    // Windows can hold a handle a moment after the process exits.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 180_000);

  /** Page through an export the way the Console does. */
  async function download(client: ReturnType<typeof as>, input: object, limit = 2) {
    let cursor: string | undefined;
    let text = "";
    let pages = 0;
    for (;;) {
      const page = await client.services.exportLogs({
        id: serviceId,
        limit,
        ...input,
        ...(cursor !== undefined && { cursor }),
      });
      text += page.text;
      pages++;
      if (page.done) return { text, pages };
      cursor = page.cursor;
    }
  }

  it("downloads compressed and live segments in order, in pages, with secrets masked", async () => {
    const { text, pages } = await download(as(owner), { format: "text" });
    const lines = text.trim().split("\n");
    expect(pages).toBeGreaterThan(1);
    expect(lines[0]).toMatch(/\[stdout\] ancient one$/);
    expect(lines[1]).toMatch(/\[stdout\] ancient two$/);
    expect(text).toContain("token is ");
    expect(text).not.toContain("s3cr3t-value");

    const nd = await download(as(owner), { format: "ndjson" }, 1000);
    const parsed = nd.text
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { ts: number; text: string });
    expect(parsed.map((l) => l.text).slice(0, 2)).toEqual(["ancient one", "ancient two"]);
    expect(parsed.some((l) => l.text.startsWith("token is "))).toBe(true);
  });

  it("limits a download to a time range", async () => {
    const recent = await download(as(owner), { format: "ndjson", since: now - hour }, 1000);
    expect(recent.text).not.toContain("ancient");
    expect(recent.text).toContain("token is ");
  });

  it("needs LOGS_VIEW", async () => {
    expect((await download(as(viewer), { format: "text" }, 1000)).text).toContain("ancient one");
    expect(await codeOf(as(nobody).services.exportLogs({ id: serviceId }))).toBe("FORBIDDEN");
    expect(await codeOf(daemon.client().services.exportLogs({ id: serviceId }))).toBe(
      "UNAUTHORIZED",
    );
  });

  it("keeps 7 days by default, and the owner changes it", async () => {
    expect(await as(owner).logs.retention()).toEqual({ maxAgeDays: 7, maxSizeMb: 512 });
    expect(await codeOf(as(viewer).logs.setRetention({ maxAgeDays: 1, maxSizeMb: 16 }))).toBe(
      "FORBIDDEN",
    );
    expect(await codeOf(as(owner).logs.setRetention({ maxAgeDays: 0, maxSizeMb: 16 }))).not.toBe(
      "OK",
    );
    expect(await as(owner).logs.setRetention({ maxAgeDays: 3, maxSizeMb: 64 })).toEqual({
      maxAgeDays: 3,
      maxSizeMb: 64,
    });
    expect(await as(owner).logs.retention()).toEqual({ maxAgeDays: 3, maxSizeMb: 64 });
  });

  it("removes logs past the limit in the background, but not the live segment", async () => {
    for (let i = 0; i < 50 && fs.existsSync(path.join(logDir, "20200101-0000.ndjson.zst")); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(fs.existsSync(path.join(logDir, "20200101-0000.ndjson.zst"))).toBe(false);
    const { text } = await download(as(owner), { format: "text" }, 1000);
    expect(text).not.toContain("ancient");
    expect(text).toContain("token is ");
  });
});
