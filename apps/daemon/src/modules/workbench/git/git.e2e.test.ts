import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../../testing/test-daemon.js";

const device = { name: "Laptop", platform: process.platform };
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-git-e2e-")));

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

/** Git outside the daemon, for the other side of pushes and pulls. */
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=Other", "-c", "user.email=other@example.com", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

// Git on Windows takes a second or more per command, and some tests run dozens.
describe("git (end to end)", { timeout: 120_000 }, () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let developer: SessionOutput;
  let viewer: SessionOutput;
  let id: string;
  let root: string;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);
  const saved = { ...process.env };

  beforeAll(async () => {
    // The machine's own Git settings (a global name, hooks, …) must not change the results.
    const emptyConfig = path.join(tmp, "empty.gitconfig");
    fs.writeFileSync(emptyConfig, "");
    process.env.GIT_CONFIG_GLOBAL = emptyConfig;
    process.env.GIT_CONFIG_NOSYSTEM = "1";
    process.env.SELFHOST_NODE_MIRROR = "http://127.0.0.1:9";
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
    const roles = await as(owner).roles.list();
    const join = async (role: string, name: string) => {
      const invite = await as(owner).invites.create({
        roleIds: [roles.find((r) => r.name === role)!.id],
        expiresInHours: 1,
      });
      return daemon.client().invites.redeem({ code: invite.code, displayName: name, device });
    };
    developer = await join("Developer", "Dev");
    viewer = await join("Viewer", "Vee");

    root = path.join(tmp, "app");
    fs.mkdirSync(path.join(root, "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "server.js"), "console.log('one')\n");
    fs.writeFileSync(path.join(root, "src", "util.js"), "export const a = 1;\n");
    fs.writeFileSync(path.join(root, ".gitignore"), "node_modules/\n");
    const project = await as(owner).projects.create({
      name: "Repo",
      path: root,
      plan,
      deploy: false,
    });
    id = project.services[0]!.id;
  }, 60_000);

  afterAll(async () => {
    await daemon.close();
    for (const key of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "SELFHOST_NODE_MIRROR"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    // Windows holds a stopped app's files for a moment: retry instead of failing on EPERM.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 60_000);

  it("starts a repository and makes the first commit", async () => {
    const none = await as(developer).git.status({ id });
    expect(none).toMatchObject({ available: true, repo: false, files: [] });
    expect(await codeOf(as(developer).git.log({ id }))).toBe("PRECONDITION_FAILED");

    const started = await as(developer).git.init({ id });
    expect(started).toMatchObject({ repo: true, branch: "main", head: null, appPath: "" });
    expect(started.files.map((f) => [f.path, f.unstaged])).toEqual([
      [".gitignore", "untracked"],
      ["server.js", "untracked"],
      ["src/", "untracked"],
    ]);
    expect(await codeOf(as(developer).git.init({ id }))).toBe("CONFLICT");

    // New files show as all added.
    const diff = await as(developer).git.diff({ id, path: "server.js" });
    expect(diff.diff).toContain("+console.log('one')");
    expect((await as(developer).git.log({ id })).commits).toEqual([]);

    const staged = await as(developer).git.stage({ id, paths: [] });
    expect(staged.files.map((f) => [f.path, f.staged, f.unstaged])).toEqual([
      [".gitignore", "added", null],
      ["server.js", "added", null],
      ["src/util.js", "added", null],
    ]);
    // Unstaging before the first commit (no HEAD yet) works too.
    const back = await as(developer).git.unstage({ id, paths: ["src/util.js"] });
    expect(back.files.find((f) => f.path === "src/")?.unstaged).toBe("untracked");
    await as(developer).git.stage({ id, paths: ["src/util.js"] });

    // Git doesn't know who's committing yet.
    expect(await codeOf(as(developer).git.commit({ id, message: "Start" }))).toBe(
      "PRECONDITION_FAILED",
    );
    const named = await as(developer).git.setIdentity({
      id,
      name: "Dev Person",
      email: "dev@example.com",
    });
    expect(named.identity).toEqual({ name: "Dev Person", email: "dev@example.com" });
    const { commit, status } = await as(developer).git.commit({ id, message: "Start\n\nBody" });
    expect(commit).toMatchObject({ subject: "Start", author: "Dev Person" });
    expect(status).toMatchObject({ head: commit.short, files: [] });
    expect(await codeOf(as(developer).git.commit({ id, message: "Again" }))).toBe("BAD_REQUEST");
  });

  it("shows, stages, unstages and discards changes", async () => {
    fs.writeFileSync(path.join(root, "server.js"), "console.log('two')\n");
    fs.writeFileSync(path.join(root, "notes.txt"), "scratch\n");
    const changed = await as(developer).git.status({ id });
    expect(changed.files.map((f) => [f.path, f.staged, f.unstaged])).toEqual([
      ["notes.txt", null, "untracked"],
      ["server.js", null, "modified"],
    ]);
    const unstaged = await as(developer).git.diff({ id, path: "server.js" });
    expect(unstaged.diff).toContain("-console.log('one')");
    expect(unstaged.diff).toContain("+console.log('two')");

    await as(developer).git.stage({ id, paths: ["server.js"] });
    expect((await as(developer).git.diff({ id, path: "server.js", staged: true })).diff).toContain(
      "+console.log('two')",
    );
    expect((await as(developer).git.diff({ id, path: "server.js" })).diff).toBe("");
    await as(developer).git.unstage({ id, paths: ["server.js"] });

    const clean = await as(developer).git.discard({ id, paths: ["server.js", "notes.txt"] });
    expect(clean.files).toEqual([]);
    expect(fs.readFileSync(path.join(root, "server.js"), "utf8")).toBe("console.log('one')\n");
    expect(fs.existsSync(path.join(root, "notes.txt"))).toBe(false);

    expect(await codeOf(as(developer).git.diff({ id, path: "../outside" }))).toBe("BAD_REQUEST");
    // Git's own folder can't be edited through the files API.
    expect(
      await codeOf(as(developer).files.write({ id, path: ".git/hooks/pre-commit", content: "x" })),
    ).toBe("BAD_REQUEST");
    expect(await codeOf(as(viewer).git.stage({ id, paths: [] }))).toBe("FORBIDDEN");
    // Viewers don't get Git at all (Developers do; roles can add GIT_READ).
    expect(await codeOf(as(viewer).git.status({ id }))).toBe("FORBIDDEN");
  });

  it("creates, switches and deletes branches", async () => {
    await as(developer).git.checkout({ id, branch: "feature", create: true });
    fs.writeFileSync(path.join(root, "feature.txt"), "new\n");
    await as(developer).git.stage({ id, paths: [] });
    await as(developer).git.commit({ id, message: "Add feature" });
    const back = await as(developer).git.checkout({ id, branch: "main" });
    expect(back.branch).toBe("main");
    expect(fs.existsSync(path.join(root, "feature.txt"))).toBe(false);

    const branches = await as(developer).git.branches({ id });
    expect(branches.current).toBe("main");
    expect(branches.local.map((b) => b.name).sort()).toEqual(["feature", "main"]);
    // Not merged: a plain delete refuses, a forced one goes ahead.
    expect(await codeOf(as(developer).git.deleteBranch({ id, branch: "feature" }))).toBe(
      "BAD_REQUEST",
    );
    const after = await as(developer).git.deleteBranch({ id, branch: "feature", force: true });
    expect(after.local.map((b) => b.name)).toEqual(["main"]);
    expect(await codeOf(as(developer).git.checkout({ id, branch: "-x" }))).toBe("BAD_REQUEST");

    const log = await as(developer).git.log({ id, limit: 1 });
    expect(log).toMatchObject({ commits: [{ subject: "Start" }], more: false });
  });

  it("pushes, pulls, and stops a merge that hit conflicts", async () => {
    expect(await codeOf(as(developer).git.push({ id }))).toBe("PRECONDITION_FAILED");
    expect(
      await codeOf(as(developer).git.addRemote({ id, name: "origin", url: "/some/local/path" })),
    ).toBe("BAD_REQUEST");
    const bare = path.join(tmp, "remote.git");
    git(tmp, "init", "-q", "--bare", "-b", "main", bare);
    // Local remotes can't be added through the API (network URLs only), so the test adds one.
    git(root, "remote", "add", "origin", bare);

    const pushed = await as(developer).git.push({ id });
    expect(pushed.output).toMatch(/-> main/);
    const tracked = await as(developer).git.status({ id });
    expect(tracked).toMatchObject({ upstream: "origin/main", ahead: 0, behind: 0 });
    expect(tracked.remotes).toEqual([{ name: "origin", url: bare }]);

    // Someone else changes the same line and pushes.
    const other = path.join(tmp, "other");
    git(tmp, "clone", "-q", bare, other);
    fs.writeFileSync(path.join(other, "server.js"), "console.log('theirs')\n");
    git(other, "commit", "-q", "-am", "Theirs");
    git(other, "push", "-q");

    await as(developer).git.fetch({ id });
    expect((await as(developer).git.status({ id })).behind).toBe(1);

    fs.writeFileSync(path.join(root, "server.js"), "console.log('mine')\n");
    await as(developer).git.stage({ id, paths: ["server.js"] });
    await as(developer).git.commit({ id, message: "Mine" });
    await as(developer).git.pull({ id });
    const conflicted = await as(developer).git.status({ id });
    expect(conflicted.operation).toBe("merge");
    expect(conflicted.files).toEqual([
      { path: "server.js", staged: null, unstaged: "modified", conflicted: true },
    ]);
    const aborted = await as(developer).git.abort({ id });
    expect(aborted).toMatchObject({ operation: null, files: [], ahead: 1, behind: 1 });
  });

  it("stashes, applies, pops and drops, and shows conflicts from a stash", async () => {
    expect(await codeOf(as(developer).git.stash({ id }))).toBe("BAD_REQUEST");
    expect((await as(developer).git.stashes({ id })).stashes).toEqual([]);

    fs.writeFileSync(path.join(root, "server.js"), "console.log('stashed')\n");
    fs.writeFileSync(path.join(root, "scratch.txt"), "untracked\n");
    const clean = await as(developer).git.stash({ id, message: "Try it", includeUntracked: true });
    expect(clean.files).toEqual([]);
    expect(fs.existsSync(path.join(root, "scratch.txt"))).toBe(false);
    const [first] = (await as(developer).git.stashes({ id })).stashes;
    expect(first).toMatchObject({ index: 0, message: "Try it", branch: "main" });

    const diff = await as(developer).git.stashDiff({ id, hash: first!.hash });
    expect(diff.diff).toContain("+console.log('stashed')");
    expect(diff.diff).toContain("+untracked");

    // Apply keeps the stash, pop removes it.
    const applied = await as(developer).git.stashApply({ id, hash: first!.hash });
    expect(applied.conflicted).toBe(false);
    expect(applied.status.files.map((f) => f.path)).toEqual(["scratch.txt", "server.js"]);
    expect((await as(developer).git.stashes({ id })).stashes).toHaveLength(1);
    await as(developer).git.discard({ id, paths: ["server.js", "scratch.txt"] });

    // A change that clashes with the stash: apply reports conflicts and keeps it.
    fs.writeFileSync(path.join(root, "server.js"), "console.log('stash two')\n");
    await as(developer).git.stash({ id });
    fs.writeFileSync(path.join(root, "server.js"), "console.log('moved on')\n");
    await as(developer).git.stage({ id, paths: ["server.js"] });
    await as(developer).git.commit({ id, message: "Move on" });
    const [newest] = (await as(developer).git.stashes({ id })).stashes;
    expect(newest!.message).toMatch(/^WIP on main: /);
    const clash = await as(developer).git.stashApply({ id, hash: newest!.hash, pop: true });
    expect(clash.conflicted).toBe(true);
    expect(clash.status.files).toEqual([
      { path: "server.js", staged: null, unstaged: "modified", conflicted: true },
    ]);
    expect((await as(developer).git.stashes({ id })).stashes).toHaveLength(2);
    git(root, "reset", "-q", "--hard");

    // Dropping goes by commit, so a stale list can't drop the wrong one.
    const { stashes } = await as(developer).git.stashDrop({ id, hash: newest!.hash });
    expect(stashes.map((s) => s.message)).toEqual(["Try it"]);
    expect(await codeOf(as(developer).git.stashDrop({ id, hash: newest!.hash }))).toBe("CONFLICT");
    // "Try it" changed the line "Move on" changed since: popping it conflicts, and a pop that
    // conflicts keeps the stash.
    const popped = await as(developer).git.stashApply({ id, hash: stashes[0]!.hash, pop: true });
    expect(popped.conflicted).toBe(true);
    expect((await as(developer).git.stashes({ id })).stashes).toHaveLength(1);
    git(root, "reset", "-q", "--hard");
    git(root, "clean", "-qfd");
    expect((await as(developer).git.stashDrop({ id, hash: stashes[0]!.hash })).stashes).toEqual([]);

    expect(await codeOf(as(viewer).git.stashes({ id }))).toBe("FORBIDDEN");
    expect(await codeOf(as(viewer).git.stash({ id }))).toBe("FORBIDDEN");
  });

  it("lists, creates, deletes and pushes tags", async () => {
    expect((await as(developer).git.tags({ id })).tags).toEqual([]);
    const earlier = (await as(developer).git.log({ id, limit: 3 })).commits[1]!;

    await as(developer).git.createTag({ id, name: "v1.0" });
    await as(developer).git.createTag({
      id,
      name: "v0.9",
      commit: earlier.short,
      message: "Release candidate",
    });
    const { tags } = await as(developer).git.tags({ id });
    expect(tags.map((t) => [t.name, t.annotated, t.message, t.tagger]).sort()).toEqual([
      ["v0.9", true, "Release candidate", "Dev Person"],
      ["v1.0", false, null, null],
    ]);
    expect(tags.find((t) => t.name === "v0.9")).toMatchObject({
      hash: earlier.hash,
      subject: earlier.subject,
    });
    const head = (await as(developer).git.log({ id, limit: 1 })).commits[0]!;
    expect(head.refs).toContain("tag: v1.0");

    expect(await codeOf(as(developer).git.createTag({ id, name: "v1.0" }))).toBe("CONFLICT");
    expect(await codeOf(as(developer).git.createTag({ id, name: "bad name" }))).toBe("BAD_REQUEST");
    expect(await codeOf(as(developer).git.createTag({ id, name: "-x" }))).toBe("BAD_REQUEST");
    expect(
      await codeOf(as(developer).git.createTag({ id, name: "ghost", commit: "deadbeef" })),
    ).toBe("BAD_REQUEST");

    // To a local bare repository: one tag, then all of them.
    const bare = path.join(tmp, "remote.git");
    await as(developer).git.pushTags({ id, name: "v1.0" });
    expect(git(bare, "tag", "--list").split("\n").filter(Boolean)).toEqual(["v1.0"]);
    await as(developer).git.pushTags({ id });
    expect(git(bare, "tag", "--list").split("\n").filter(Boolean).sort()).toEqual(["v0.9", "v1.0"]);
    expect(await codeOf(as(developer).git.pushTags({ id, remote: "nowhere" }))).toBe(
      "PRECONDITION_FAILED",
    );

    const after = await as(developer).git.deleteTag({ id, name: "v0.9" });
    expect(after.tags.map((t) => t.name)).toEqual(["v1.0"]);
    expect(await codeOf(as(developer).git.deleteTag({ id, name: "v0.9" }))).toBe("BAD_REQUEST");
    expect(await codeOf(as(viewer).git.createTag({ id, name: "x" }))).toBe("FORBIDDEN");
    expect(await codeOf(as(viewer).git.pushTags({ id }))).toBe("FORBIDDEN");
  });

  it("only clones from network addresses into an empty folder", async () => {
    expect(
      await codeOf(
        as(owner).git.clone({ url: path.join(tmp, "remote.git"), path: path.join(tmp, "c1") }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await codeOf(
        as(owner).git.clone({ url: "ext::sh -c touch% /tmp/pwned", path: path.join(tmp, "c2") }),
      ),
    ).toBe("BAD_REQUEST");
    expect(
      await codeOf(as(owner).git.clone({ url: "https://example.com/a.git", path: root })),
    ).toBe("CONFLICT");
    expect(
      await codeOf(
        as(viewer).git.clone({ url: "https://example.com/a.git", path: path.join(tmp, "c3") }),
      ),
    ).toBe("FORBIDDEN");
  });

  // Clones a tiny public repository for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "clones a public repository",
    async () => {
      const target = path.join(tmp, "hello-world");
      const { path: cloned } = await as(owner).git.clone({
        url: "https://github.com/octocat/Hello-World.git",
        path: target,
      });
      expect(cloned).toBe(target);
      expect(fs.existsSync(path.join(target, "README"))).toBe(true);
    },
    120_000,
  );
});
