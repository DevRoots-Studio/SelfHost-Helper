import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";
import { nextDaily } from "./backups.service.js";

const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-backups-e2e-"));
const plan: Plan = {
  detector: "custom",
  confidence: 1,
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

describe("backups (end to end)", { timeout: 120_000 }, () => {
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
    // Windows holds a stopped app's files for a moment: retry instead of failing on EPERM.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("backs up the workspace and restores it, secrets and all, with its passphrase", async () => {
    expect(await codeOf(as(viewer).backups.get())).toBe("FORBIDDEN");
    expect(await codeOf(as(owner).backups.create())).toBe("PRECONDITION_FAILED"); // no passphrase yet
    expect(await codeOf(as(owner).backups.setPassphrase({ passphrase: "short" }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      (await as(owner).backups.setPassphrase({ passphrase: "correct horse battery" }))
        .hasPassphrase,
    ).toBe(true);

    const kept = await as(owner).projects.create({
      name: "Kept",
      path: folder("kept"),
      plan,
      env: [
        { key: "API_TOKEN", value: "super-secret-value", secret: true },
        { key: "MODE", value: "production", secret: false },
      ],
      deploy: false,
    });
    const backup = await as(owner).backups.create();
    expect(backup).toMatchObject({ trigger: "manual" });
    expect(backup.name).toMatch(/\.selfhost-backup$/);
    const state = await as(owner).backups.get();
    expect(state.backups.map((b) => b.name)).toEqual([backup.name]);
    // The file is sealed: the secret isn't in it as plain text.
    const file = Buffer.from(
      (await as(owner).backups.download({ name: backup.name })).content,
      "base64",
    );
    expect((await import("node:zlib")).gunzipSync(file).toString()).not.toContain(
      "super-secret-value",
    );

    // Changes after the backup…
    await as(owner).projects.delete({ id: kept.id });
    await as(owner).projects.create({
      name: "Added later",
      path: folder("later"),
      plan,
      deploy: false,
    });

    // A wrong passphrase changes nothing.
    expect(await codeOf(as(owner).backups.restore({ name: backup.name, passphrase: "nope" }))).toBe(
      "PRECONDITION_FAILED",
    );
    expect((await as(owner).projects.list()).map((p) => p.name)).toEqual(["Added later"]);

    // The right one brings the backup back, exactly.
    expect(
      await as(owner).backups.restore({ name: backup.name, passphrase: "correct horse battery" }),
    ).toEqual({
      workspace: expect.any(String),
      restartsEngine: true,
    });
    const projects = await as(owner).projects.list();
    expect(projects.map((p) => p.name)).toEqual(["Kept"]);
    const env = await as(owner).services.env({ id: projects[0]!.services[0]!.id });
    expect(env).toEqual(
      expect.arrayContaining([
        { key: "API_TOKEN", value: "super-secret-value", secret: true },
        { key: "MODE", value: "production", secret: false },
      ]),
    );

    // From an uploaded file too; and a file that isn't a backup is refused.
    await as(owner).projects.create({
      name: "Again later",
      path: folder("again"),
      plan,
      deploy: false,
    });
    await as(owner).backups.restore({
      content: file.toString("base64"),
      passphrase: "correct horse battery",
    });
    expect((await as(owner).projects.list()).map((p) => p.name)).toEqual(["Kept"]);
    expect(
      await codeOf(
        as(owner).backups.restore({
          content: Buffer.from("hi").toString("base64"),
          passphrase: "x",
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("plans a daily backup, keeps the newest ones, and deletes on request", async () => {
    const planned = await as(owner).backups.setSettings({ dailyAt: "03:30", keep: 2 });
    expect(planned.nextRunAt).toBeGreaterThan(Date.now());
    for (let i = 0; i < 3; i++) {
      await as(owner).backups.create();
      await new Promise((r) => setTimeout(r, 1100)); // names carry the second
    }
    const { backups } = await as(owner).backups.get();
    expect(backups).toHaveLength(2);
    await as(owner).backups.remove({ name: backups[0]!.name });
    expect((await as(owner).backups.get()).backups).toHaveLength(1);
    expect(await codeOf(as(owner).backups.download({ name: "nope.selfhost-backup" }))).toBe(
      "NOT_FOUND",
    );
  });
});

describe("nextDaily", () => {
  it("is later today, or tomorrow once the time has passed", () => {
    const morning = new Date(2026, 11, 6, 2, 0).getTime();
    expect(new Date(nextDaily("03:30", morning)).getHours()).toBe(3);
    expect(new Date(nextDaily("03:30", morning)).getDate()).toBe(6);
    const evening = new Date(2026, 11, 6, 22, 0).getTime();
    expect(new Date(nextDaily("03:30", evening)).getDate()).toBe(7);
  });
});
