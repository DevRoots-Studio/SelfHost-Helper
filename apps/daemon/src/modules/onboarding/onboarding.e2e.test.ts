import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-onboarding-e2e-"));
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args], {
    cwd,
    stdio: "pipe",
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

describe("first-run guide (end to end)", { timeout: 120_000 }, () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let viewer: SessionOutput;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);
  const home = path.join(tmp, "home");

  beforeAll(async () => {
    // A stand-in for the examples repository, offline.
    const source = path.join(tmp, "examples");
    fs.mkdirSync(path.join(source, "static", "plain-html"), { recursive: true });
    fs.writeFileSync(path.join(source, "static", "plain-html", "index.html"), "<h1>It works</h1>");
    git(tmp, "init", "-q", "-b", "main", source);
    git(source, "add", ".");
    git(source, "commit", "-q", "-m", "Examples");
    process.env.SELFHOST_EXAMPLES_REPO = source;
    process.env.SELFHOST_EXAMPLES_HOME = home;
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
    delete process.env.SELFHOST_EXAMPLES_REPO;
    delete process.env.SELFHOST_EXAMPLES_HOME;
    // Windows holds a stopped app's files for a moment: retry instead of failing on EPERM.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("gets the examples, launches one as an app, and remembers who has finished", async () => {
    expect(await as(owner).onboarding.get()).toEqual({ done: false, projectId: null });
    expect(await codeOf(as(viewer).onboarding.start({ example: "static/plain-html" }))).toBe(
      "FORBIDDEN",
    );

    const started = await as(owner).onboarding.start({ example: "static/plain-html" });
    expect(started.projectId).toEqual(expect.any(String));
    const project = await as(owner).projects.get({ id: started.projectId! });
    expect(project).toMatchObject({ name: "A web page" });
    expect(project.services[0]!.source.path).toBe(
      path.join(home, "SelfHost Apps", "selfhost-examples", "static", "plain-html"),
    );
    expect(project.services[0]!.kind).toBe("static");

    // A second try uses the examples already there.
    const again = await as(owner).onboarding.start({ example: "static/plain-html" });
    expect(again.projectId).not.toBe(started.projectId);

    expect(await as(owner).onboarding.complete()).toEqual({
      done: true,
      projectId: again.projectId,
    });
    expect((await as(owner).onboarding.get()).done).toBe(true);
    // Per person: the viewer hasn't finished it.
    expect(await as(viewer).onboarding.get()).toEqual({ done: false, projectId: null });
  });
});
