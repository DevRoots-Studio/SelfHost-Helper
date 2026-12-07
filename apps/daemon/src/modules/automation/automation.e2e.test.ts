import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

// A real engine and app; the "remote" is a bare repository on disk, pushed to from a second clone.
const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-automation-e2e-"));

const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    "git",
    [
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "init.defaultBranch=main",
      ...args,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

const SERVER = `require("http").createServer((q, s) => s.end("v1")).listen(process.env.PORT);\n`;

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

describe("automatic deployments (end to end)", { timeout: 120_000 }, () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let viewer: SessionOutput;
  let serviceId: string;
  let projectId: string;
  const bare = path.join(tmp, "remote.git");
  const app = path.join(tmp, "app");
  const other = path.join(tmp, "other");
  const as = (s: SessionOutput) => daemon.client(s.accessToken);

  /** A commit made elsewhere and pushed, as a teammate would; returns its hash. */
  const push = (file: string, text: string, subject: string) => {
    fs.writeFileSync(path.join(other, file), text);
    git(other, "add", file);
    git(other, "commit", "-q", "-m", subject);
    git(other, "push", "-q", "origin", "main");
    return git(other, "rev-parse", "HEAD");
  };

  const deployments = async () => as(owner).services.deployments({ id: serviceId, limit: 20 });

  async function settled() {
    for (let i = 0; i < 150; i++) {
      const [latest] = await deployments();
      if (latest && !["queued", "building", "starting"].includes(latest.state)) return latest;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error("deployment didn't settle");
  }

  /** The latest deployment ends up running; when it doesn't, the failure says why. */
  async function expectRunning() {
    const latest = await settled();
    expect(latest.state, latest.error ?? "no error recorded").toBe("running");
  }

  beforeAll(async () => {
    process.env.SELFHOST_NODE_MIRROR = "http://127.0.0.1:9";
    git(tmp, "init", "-q", "--bare", bare);
    git(tmp, "clone", "-q", bare, other);
    fs.writeFileSync(path.join(other, "server.js"), SERVER);
    git(other, "add", "server.js");
    git(other, "commit", "-q", "-m", "First");
    git(other, "branch", "-M", "main");
    git(other, "push", "-q", "-u", "origin", "main");
    git(tmp, "clone", "-q", bare, app);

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
    viewer = await daemon
      .client()
      .invites.redeem({ code: invite.code, displayName: "Viewer", device });

    const project = await as(owner).projects.create({ name: "Followed", path: app, plan });
    projectId = project.id;
    serviceId = project.services[0]!.id;
    await settled();
  }, 120_000);

  afterAll(async () => {
    await as(owner)
      .services.stop({ id: serviceId })
      .catch(() => undefined);
    await daemon.close();
    delete process.env.SELFHOST_NODE_MIRROR;
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 180_000);

  it("starts off, and follows the folder's upstream once on", async () => {
    const before = await as(owner).automation.get({ id: serviceId });
    expect(before.git).toMatchObject({ mode: "off", branch: null, pending: null });
    expect(before.schedule.schedule).toBeNull();

    const on = await as(owner).automation.setGit({ id: serviceId, mode: "notify" });
    expect(on.git).toMatchObject({ mode: "notify", tracking: "origin/main", intervalMinutes: 5 });
    expect(await codeOf(as(viewer).automation.setGit({ id: serviceId, mode: "deploy" }))).toBe(
      "FORBIDDEN",
    );
    expect((await as(viewer).automation.get({ id: serviceId })).git.mode).toBe("notify");
  }, 60_000);

  it("tells about new commits in notify mode, and deploys them on request", async () => {
    const commit = push("README.md", "hello\n", "Add a readme");
    const checked = await as(owner).automation.check({ id: serviceId });
    expect(checked.git.error).toBeNull();
    expect(checked.git.pending).toEqual({
      count: 1,
      latest: { commit, subject: "Add a readme" },
    });
    // Notify mode leaves the folder alone.
    expect(git(app, "rev-parse", "HEAD")).not.toBe(commit);

    const deployment = await as(owner).automation.deployPending({ id: serviceId });
    expect(deployment.trigger).toBe("git");
    expect(deployment.revision).toEqual({ commit, subject: "Add a readme" });
    expect(git(app, "rev-parse", "HEAD")).toBe(commit);
    await expectRunning();
    expect((await as(owner).automation.get({ id: serviceId })).git.pending).toBeNull();
  }, 60_000);

  it("pulls and deploys new commits by itself in deploy mode", async () => {
    await as(owner).automation.setGit({ id: serviceId, mode: "deploy" });
    const before = (await deployments()).length;
    const commit = push("CHANGELOG.md", "v2\n", "Note the change");
    await as(owner).automation.check({ id: serviceId });
    expect(git(app, "rev-parse", "HEAD")).toBe(commit);
    const list = await deployments();
    expect(list).toHaveLength(before + 1);
    expect(list[0]).toMatchObject({
      trigger: "git",
      revision: { commit, subject: "Note the change" },
    });
    await expectRunning();
  }, 60_000);

  it("deploys at once when a signed webhook says something was pushed", async () => {
    await as(owner).automation.setGit({ id: serviceId, mode: "deploy" });
    expect(
      await codeOf(as(viewer).automation.setWebhook({ id: serviceId, action: "create" })),
    ).toBe("FORBIDDEN");
    const made = await as(owner).automation.setWebhook({ id: serviceId, action: "create" });
    const hook = made.automation.git.webhook!;
    expect(hook.path).toMatch(/^\/hooks\/[\w-]{20,}$/);
    expect(made.secret).toMatch(/^[0-9a-f]{64}$/);

    const fastify = daemon.app.getHttpAdapter().getInstance();
    const body = JSON.stringify({ ref: "refs/heads/main" });
    const sign = (secret: string) =>
      `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
    const send = (signature: string, event = "push", url = hook.path) =>
      fastify.inject({
        method: "POST",
        url,
        headers: {
          "content-type": "application/json",
          "x-github-event": event,
          "x-hub-signature-256": signature,
        },
        payload: body,
      });
    expect((await send(sign(made.secret!), "ping")).statusCode).toBe(200);
    expect((await send(sign("not the secret"))).statusCode).toBe(401);
    expect((await send(sign(made.secret!), "push", "/hooks/nothing-here")).statusCode).toBe(404);

    const before = (await deployments()).length;
    const commit = push("WEBHOOK.md", "hi\n", "Pushed, with a webhook");
    expect((await send(sign(made.secret!))).statusCode).toBe(202);
    for (let i = 0; i < 150 && git(app, "rev-parse", "HEAD") !== commit; i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(git(app, "rev-parse", "HEAD")).toBe(commit);
    // The pull lands before the deployment is recorded: wait for it, then for it to settle.
    for (let i = 0; i < 150 && (await deployments()).length < before + 1; i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(await deployments()).toHaveLength(before + 1);
    await expectRunning();
    expect(
      (await as(owner).automation.get({ id: serviceId })).git.webhook!.lastDeliveryAt,
    ).not.toBeNull();

    // A new secret keeps the address and retires the old one; removing it closes the address.
    const rotated = await as(owner).automation.setWebhook({ id: serviceId, action: "rotate" });
    expect(rotated.automation.git.webhook!.path).toBe(hook.path);
    expect((await send(sign(made.secret!))).statusCode).toBe(401);
    expect((await send(sign(rotated.secret!), "ping")).statusCode).toBe(200);
    await as(owner).automation.setWebhook({ id: serviceId, action: "remove" });
    expect((await send(sign(rotated.secret!), "ping")).statusCode).toBe(404);
  }, 60_000);

  it("never touches uncommitted changes: it says why and waits", async () => {
    fs.writeFileSync(path.join(app, "server.js"), SERVER.replace("v1", "local edit"));
    const before = git(app, "rev-parse", "HEAD");
    const count = (await deployments()).length;
    push("NOTES.md", "more\n", "More notes");
    const checked = await as(owner).automation.check({ id: serviceId });
    expect(checked.git.error).toMatch(/isn't committed/);
    expect(git(app, "rev-parse", "HEAD")).toBe(before);
    expect(fs.readFileSync(path.join(app, "server.js"), "utf8")).toContain("local edit");
    expect(await deployments()).toHaveLength(count);

    // Once the change is gone, the next check brings the commit in.
    git(app, "checkout", "--", "server.js");
    const after = await as(owner).automation.check({ id: serviceId });
    expect(after.git.error).toBeNull();
    expect(git(app, "log", "-1", "--format=%s")).toBe("More notes");
  }, 60_000);

  it("reports a branch the remote doesn't have, and turns off cleanly", async () => {
    const wrong = await as(owner).automation.setGit({
      id: serviceId,
      mode: "deploy",
      branch: "nope",
    });
    expect(wrong.git.tracking).toBe("origin/nope");
    expect((await as(owner).automation.check({ id: serviceId })).git.error).toMatch(
      /no branch named nope/,
    );
    expect(
      await codeOf(as(owner).automation.setGit({ id: serviceId, mode: "deploy", branch: "-x" })),
    ).toBe("BAD_REQUEST");

    const off = await as(owner).automation.setGit({ id: serviceId, mode: "off" });
    expect(off.git).toMatchObject({ mode: "off", error: null, nextCheckAt: null });
    expect(await codeOf(as(owner).automation.check({ id: serviceId }))).toBe("PRECONDITION_FAILED");
  }, 60_000);

  it("plans scheduled redeploys, and refuses schedules that never run", async () => {
    const daily = await as(owner).automation.setSchedule({
      id: serviceId,
      schedule: { kind: "daily", time: "03:30" },
    });
    const next = new Date(daily.schedule.nextRunAt!);
    expect(next.getTime()).toBeGreaterThan(Date.now());
    expect(next.getTime() - Date.now()).toBeLessThanOrEqual(25 * 3600_000);
    expect([next.getHours(), next.getMinutes()]).toEqual([3, 30]);
    expect(daily.schedule.timeZone).toBeTruthy();

    expect(
      await codeOf(
        as(owner).automation.setSchedule({
          id: serviceId,
          schedule: { kind: "cron", expression: "0 0 30 2 *" },
        }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await codeOf(
        as(viewer).automation.setSchedule({
          id: serviceId,
          schedule: { kind: "daily", time: "01:00" },
        }),
      ),
    ).toBe("FORBIDDEN");

    const cleared = await as(owner).automation.setSchedule({ id: serviceId, schedule: null });
    expect(cleared.schedule).toMatchObject({ schedule: null, nextRunAt: null });
    expect((await as(owner).projects.get({ id: projectId })).services[0]!.id).toBe(serviceId);
  }, 60_000);
});
