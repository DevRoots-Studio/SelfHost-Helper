import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput, TerminalLine } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-workbench-e2e-"));

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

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

describe("workbench: files, console, tunnels (end to end)", () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let developer: SessionOutput;
  let serviceId: string;
  let root: string;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);

  beforeAll(async () => {
    process.env.SELFHOST_NODE_MIRROR = "http://127.0.0.1:9";
    // Tunnels fail to download cloudflared at once instead of reaching GitHub.
    process.env.SELFHOST_CLOUDFLARED_URL = "http://127.0.0.1:9";
    // Search falls back to the computer's ripgrep or the built-in search instead of downloading.
    process.env.SELFHOST_RIPGREP_MIRROR = "http://127.0.0.1:9";
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
    const roles = await as(owner).roles.list();
    const invite = await as(owner).invites.create({
      roleIds: [roles.find((r) => r.name === "Developer")!.id],
      expiresInHours: 1,
    });
    developer = await daemon
      .client()
      .invites.redeem({ code: invite.code, displayName: "Dev", device });

    root = path.join(tmp, "app");
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "app" }));
    fs.writeFileSync(path.join(root, "server.js"), "console.log('hi')");
    fs.writeFileSync(path.join(root, "logo.bin"), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(tmp, "outside.txt"), "not yours");
    const project = await as(owner).projects.create({
      name: "Workbench",
      path: root,
      plan,
      env: [{ key: "API_TOKEN", value: "super-secret-value", secret: true }],
      deploy: false,
    });
    serviceId = project.services[0]!.id;
  }, 60_000);

  afterAll(async () => {
    await daemon.close();
    delete process.env.SELFHOST_NODE_MIRROR;
    delete process.env.SELFHOST_CLOUDFLARED_URL;
    delete process.env.SELFHOST_RIPGREP_MIRROR;
    // Windows holds a stopped app's files for a moment: retry instead of failing on EPERM.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("renames and recolors an app", async () => {
    const project = (await as(owner).projects.list())[0]!;
    const updated = await as(developer).projects.update({
      id: project.id,
      name: "Bench",
      color: "rose",
      icon: "rocket",
    });
    expect(updated).toMatchObject({ name: "Bench", color: "rose", icon: "rocket" });
    expect(await codeOf(as(owner).projects.update({ id: project.id, color: "Not A Key" }))).toBe(
      "BAD_REQUEST",
    );
  });

  it("streams live events to members", async () => {
    const project = (await as(owner).projects.list())[0]!;
    const stream = await as(developer).events.stream();
    const next = stream.next();
    await new Promise((r) => setTimeout(r, 200)); // let the subscription reach the daemon
    await as(owner).projects.update({ id: project.id, name: "Streamed" });
    const { value } = await next;
    expect(value).toMatchObject({
      type: "project.changed",
      projectId: project.id,
      change: "updated",
    });
    await stream.return?.();
  });

  it("changes how an app runs", async () => {
    const updated = await as(developer).services.update({
      id: serviceId,
      restartPolicy: "always",
      autoStart: false,
    });
    expect(updated).toMatchObject({ restartPolicy: "always", autoStart: false });
    const again = (await as(owner).projects.list())[0]!.services[0]!;
    expect(again).toMatchObject({ restartPolicy: "always", autoStart: false });
    expect(again).toMatchObject({ driver: "native", limits: { cpus: null, memoryMb: null } });
  });

  it("keeps CPU and memory limits for apps in Docker only", async () => {
    await expect(
      as(developer).services.update({ id: serviceId, limits: { cpus: 1, memoryMb: 256 } }),
    ).rejects.toThrow(/need Docker/);
    // Clearing them is fine anywhere.
    const cleared = await as(developer).services.update({
      id: serviceId,
      limits: { cpus: null, memoryMb: null },
    });
    expect(cleared.limits).toEqual({ cpus: null, memoryMb: null });
  });

  it("reports CPU and memory for an app", async () => {
    const stats = await as(developer).stats.get({ id: serviceId });
    expect(stats).toMatchObject({ running: false, cpu: null, memory: null, processes: 0 });
    expect(stats.host.cores).toBeGreaterThan(0);
    expect(stats.history.length).toBeGreaterThan(0);
    // A stopped app has no recorded history yet; each range says its resolution.
    expect(await as(developer).stats.history({ id: serviceId, range: "24h" })).toEqual({
      range: "24h",
      resolution: "minute",
      points: [],
    });
    expect((await as(developer).stats.history({ id: serviceId, range: "30d" })).resolution).toBe(
      "hour",
    );
  });

  it("searches the app folder, for members who may read its files", async () => {
    fs.writeFileSync(path.join(root, "src", "search-me.js"), "const needle = 1;\nneedle++;\n");
    const found = await as(developer).files.search({ id: serviceId, query: "needle" });
    expect(found.matches).toEqual([
      {
        path: "src/search-me.js",
        line: 1,
        column: 6,
        length: 6,
        preview: "const needle = 1;",
        ranges: [[6, 12]],
      },
      {
        path: "src/search-me.js",
        line: 2,
        column: 0,
        length: 6,
        preview: "needle++;",
        ranges: [[0, 6]],
      },
    ]);
    expect(found.truncated).toBe(false);
    // Globs can't reach outside the folder, and a bad pattern says so.
    expect(
      await codeOf(as(developer).files.search({ id: serviceId, query: "x", include: "../*" })),
    ).toBe("BAD_REQUEST");
    expect(
      await codeOf(as(developer).files.search({ id: serviceId, query: "(", regex: true })),
    ).toBe("BAD_REQUEST");
    // A viewer can't read files, so can't search them either.
    const roles = await as(owner).roles.list();
    const invite = await as(owner).invites.create({
      roleIds: [roles.find((r) => r.name === "Viewer")!.id],
      expiresInHours: 1,
    });
    const viewer = await daemon
      .client()
      .invites.redeem({ code: invite.code, displayName: "Viewer", device });
    expect(await codeOf(as(viewer).files.search({ id: serviceId, query: "needle" }))).toBe(
      "FORBIDDEN",
    );
    fs.rmSync(path.join(root, "src", "search-me.js"));
  });

  it("lists, reads, writes and manages files inside the app folder only", async () => {
    const top = await as(developer).files.list({ id: serviceId, path: "" });
    expect(top.entries.map((e) => [e.name, e.kind])).toEqual([
      ["src", "directory"],
      ["logo.bin", "file"],
      ["package.json", "file"],
      ["server.js", "file"],
    ]);

    const file = await as(developer).files.read({ id: serviceId, path: "server.js" });
    expect(file).toMatchObject({ content: "console.log('hi')", binary: false });
    expect(await as(developer).files.read({ id: serviceId, path: "logo.bin" })).toMatchObject({
      content: null,
      binary: true,
    });

    const saved = await as(developer).files.write({
      id: serviceId,
      path: "server.js",
      content: "console.log('changed')",
      expectedModifiedAt: file.modifiedAt,
    });
    expect(fs.readFileSync(path.join(root, "server.js"), "utf8")).toBe("console.log('changed')");
    // Saving again from the old copy is a conflict.
    fs.utimesSync(path.join(root, "server.js"), new Date(), new Date(Date.now() + 5000));
    expect(
      await codeOf(
        as(developer).files.write({
          id: serviceId,
          path: "server.js",
          content: "stale",
          expectedModifiedAt: saved.modifiedAt,
        }),
      ),
    ).toBe("CONFLICT");

    await as(developer).files.create({ id: serviceId, path: "src/util/a.ts", kind: "file" });
    await as(developer).files.rename({ id: serviceId, from: "src/util/a.ts", to: "src/b.ts" });
    expect(fs.existsSync(path.join(root, "src", "b.ts"))).toBe(true);
    await as(developer).files.remove({ id: serviceId, path: "src/util" });
    expect(fs.existsSync(path.join(root, "src", "util"))).toBe(false);

    for (const p of ["../outside.txt", "src/../../outside.txt"]) {
      expect(await codeOf(as(developer).files.read({ id: serviceId, path: p }))).toBe(
        "BAD_REQUEST",
      );
    }
    expect(
      await codeOf(
        as(developer).files.read({ id: serviceId, path: path.join(tmp, "outside.txt") }),
      ),
    ).toBe("BAD_REQUEST");
    expect(await codeOf(as(developer).files.remove({ id: serviceId, path: "" }))).toBe(
      "BAD_REQUEST",
    );
  });

  it("runs console commands with the app's settings, masking secrets", async () => {
    // The Developer role can't open a console by default.
    expect(await codeOf(as(developer).terminal.run({ id: serviceId, command: "node -v" }))).toBe(
      "FORBIDDEN",
    );
    const echo =
      process.platform === "win32"
        ? "echo token=%API_TOKEN% & node -v"
        : 'echo "token=$API_TOKEN"; node -v';
    const session = await as(owner).terminal.run({ id: serviceId, command: echo });
    expect(session.state).toBe("running");

    let lines: TerminalLine[] = [];
    for (let i = 0; i < 100; i++) {
      const feed = await as(owner).terminal.feed({ id: serviceId });
      lines = feed.lines;
      if (feed.sessions.find((s) => s.id === session.id)?.state !== "running") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const text = lines.map((l) => l.text).join("\n");
    expect(text).toContain("token=••••••");
    expect(text).not.toContain("super-secret-value");
    expect(text).toContain(process.version);
    expect(text).toMatch(/Exited with code 0/);

    // A command that waits for input, then gets stopped.
    const waiting = await as(owner).terminal.run({
      id: serviceId,
      command: `node -e "process.stdin.once('data', d => { console.log('got ' + d.toString().trim()); process.exit(0) })"`,
    });
    await new Promise((r) => setTimeout(r, 500));
    await as(owner).terminal.input({ sessionId: waiting.id, data: "yes" });
    for (let i = 0; i < 50; i++) {
      const feed = await as(owner).terminal.feed({ id: serviceId });
      if (feed.lines.some((l) => l.text === "got yes")) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    const feed = await as(owner).terminal.feed({ id: serviceId });
    expect(feed.lines.some((l) => l.text === "got yes")).toBe(true);
    const sleeper = await as(owner).terminal.run({
      id: serviceId,
      command: `node -e "setTimeout(() => {}, 60000)"`,
    });
    expect((await as(owner).terminal.kill({ sessionId: sleeper.id })).state).toBe("killed");

    const after = await as(owner).terminal.feed({ id: serviceId, cursor: feed.cursor });
    expect(after.lines.every((l) => l.seq > feed.cursor)).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect((await as(owner).terminal.clear({ id: serviceId })).cleared).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it("validates tunnels before starting cloudflared", async () => {
    const off = await as(owner).tunnels.get({ id: serviceId });
    expect(off).toMatchObject({ configured: false, state: "off" });
    expect(await codeOf(as(developer).tunnels.start({ id: serviceId, kind: "quick" }))).toBe(
      "FORBIDDEN",
    );
    expect(await codeOf(as(owner).tunnels.start({ id: serviceId, kind: "token" }))).toBe(
      "BAD_REQUEST",
    );
    expect(
      await codeOf(
        as(owner).tunnels.start({
          id: serviceId,
          kind: "token",
          token: "x".repeat(40),
          hostname: "not a host",
        }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("streams tunnel state changes", async () => {
    const stream = await as(developer).events.stream();
    const states: string[] = [];
    const reading = (async () => {
      for await (const event of stream) {
        if (event.type !== "tunnel.changed") continue;
        expect(event).toMatchObject({ serviceId });
        states.push(event.state);
        if (event.state === "off") return;
      }
    })();
    await new Promise((r) => setTimeout(r, 200)); // let the subscription reach the daemon
    await as(owner).tunnels.start({
      id: serviceId,
      kind: "token",
      token: "x".repeat(40),
      hostname: "app.example.com",
      autoStart: false,
    });
    for (let i = 0; i < 100 && !states.includes("failed"); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    await as(owner).tunnels.stop({ id: serviceId });
    await reading;
    // cloudflared can't be downloaded here, so it fails; stopping turns it off.
    expect(states).toEqual(["installing", "failed", "off"]);
  });
});
