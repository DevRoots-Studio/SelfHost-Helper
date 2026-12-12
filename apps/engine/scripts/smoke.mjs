// Runs the compiled engine (bin/selfhost) the way a user's computer does, and checks it works:
// it starts, a Node app and a static site deploy and answer (the supervisor and the static file
// server are the same executable), the desktop app's everyday calls and live events work, and the
// command line talks to it. CI runs this on Windows,
// macOS and Linux after `compile` (ADR-0059). It stops everything it started.
//
// SELFHOST_SMOKE_ENGINE=<path> checks another build of the engine instead, such as the Go one
// (ADR-0060): both must pass the same script.
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";

const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.platform === "win32" ? "selfhost.exe" : "selfhost";
// The long form of the path: Windows' temp folder can come as a short 8.3 name (RUNNER~1), and
// the processes' paths are long.
const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-smoke-")));
// Its own copy, so the processes it starts can be told apart by their executable.
const bin = path.join(tmp, "bin", exe);
fs.mkdirSync(path.dirname(bin));
fs.copyFileSync(process.env.SELFHOST_SMOKE_ENGINE ?? path.join(engine, "bin", exe), bin);

const id = crypto.randomBytes(4).toString("hex");
const pipe = (name) =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\selfhost-smoke-${id}-${name}`
    : path.join(tmp, `${name}.sock`);
const enginePipe = pipe("engine");
const logFile = path.join(tmp, "engine.log");
const log = fs.openSync(logFile, "a");
const child = spawn(bin, ["serve"], {
  env: {
    ...process.env,
    SELFHOST_DATA_DIR: path.join(tmp, "data"),
    SELFHOST_LISTEN: `pipe:${enginePipe}`,
    SELFHOST_SUPERVISOR_PIPE: pipe("supervisor"),
    // CI machines have no usable keychain.
    SELFHOST_SECRET_STORE: "file",
  },
  stdio: ["ignore", log, log],
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const client = createLocalDaemonClient(enginePipe);
let owner;
/** Services this script deployed, to stop at the end. */
const deployed = [];

try {
  const started = Date.now();
  for (;;) {
    try {
      await client.system.hello();
      break;
    } catch {
      if (child.exitCode !== null) throw new Error(`The engine exited (${child.exitCode})`);
      if (Date.now() - started > 60_000) throw new Error("The engine didn't answer in 60 s");
      await sleep(250);
    }
  }
  console.log(`Engine answered in ${Date.now() - started} ms`);

  const { setupCode } = await client.auth.setupStatus();
  const session = await client.auth.redeemSetup({
    code: setupCode,
    displayName: "Smoke",
    device: { name: "smoke", platform: process.platform },
  });
  owner = createLocalDaemonClient(enginePipe, {
    headers: () => ({ authorization: `Bearer ${session.accessToken}` }),
  });

  const app = path.join(tmp, "app");
  fs.mkdirSync(app);
  fs.writeFileSync(
    path.join(app, "server.js"),
    'require("http").createServer((q, s) => s.end("hello " + process.env.GREETING))' +
      '.listen(process.env.PORT, "127.0.0.1");\n',
  );
  fs.writeFileSync(
    path.join(app, "package.json"),
    JSON.stringify({ name: "smoke-app", version: "1.0.0", scripts: { start: "node server.js" } }),
  );
  const site = path.join(tmp, "site");
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, "index.html"), "<h1>static site</h1>\n");

  // Live events, as the desktop app follows them (ADR-0023).
  const seen = [];
  const watching = new AbortController();
  const stream = await owner.events.stream(undefined, { signal: watching.signal });
  const reading = (async () => {
    try {
      for await (const event of stream) seen.push(event);
    } catch {
      // Stopped below.
    }
  })();

  const nodeApp = await deploy(app, "hello smoke");
  await deploy(site, "<h1>static site</h1>");

  // The app's CPU and memory, from its process tree (ADR-0030), and the host's tools.
  const appService = (await owner.projects.get({ id: nodeApp.id })).services[0];
  const stats = await owner.stats.get({ id: appService.id });
  if (!stats.running || !stats.pid || !(stats.memory > 0) || stats.host.cores < 1) {
    throw new Error(`stats: ${JSON.stringify(stats)}`);
  }
  const tools = await owner.toolchain.get();
  if (tools.capabilities.find((c) => c.id === "runtime.node")?.state !== "available") {
    throw new Error("the toolchain didn't find Node.js");
  }
  console.log(`stats: ${Math.round(stats.memory / 1048576)} MiB; toolchain: ok`);

  // The app console runs a command in the app with its runtime on PATH.
  const command = await owner.terminal.run({ id: appService.id, command: "node --version" });
  let output;
  for (const end = Date.now() + 60_000; !output; await sleep(200)) {
    if (Date.now() > end) throw new Error("The console command didn't finish in 60 s");
    const feed = await owner.terminal.feed({ id: appService.id });
    if (feed.sessions.some((s) => s.id === command.id && s.state !== "running")) {
      output = feed.lines.filter((l) => l.sessionId === command.id);
    }
  }
  if (!output.some((l) => l.stream === "stdout" && /^v\d+\./.test(l.text))) {
    throw new Error(`console: ${JSON.stringify(output)}`);
  }
  console.log(`console: ${output.find((l) => l.stream === "stdout").text}`);

  // Automatic deployments: a schedule's next run, then cleared.
  const scheduled = await owner.automation.setSchedule({
    id: appService.id,
    schedule: { kind: "weekly", day: 1, time: "03:30" },
  });
  const next = new Date(scheduled.schedule.nextRunAt);
  if (next.getDay() !== 1 || next.getHours() !== 3 || next.getMinutes() !== 30) {
    throw new Error(`schedule: ${JSON.stringify(scheduled.schedule)}`);
  }
  const cleared = await owner.automation.setSchedule({ id: appService.id, schedule: null });
  if (cleared.schedule.nextRunAt !== null || cleared.git.mode !== "off") {
    throw new Error(`automation: ${JSON.stringify(cleared)}`);
  }
  console.log(`automation: next run ${next.toISOString()}`);

  // The app's files: listed, read and searched.
  const listing = await owner.files.list({ id: appService.id });
  const entry = listing.entries.find((e) => e.kind === "file");
  const file = entry && (await owner.files.read({ id: appService.id, path: entry.path }));
  const found = await owner.files.search({ id: appService.id, query: "createServer" });
  if (!file || file.content === null || found.matches.length === 0) {
    throw new Error(`files: ${JSON.stringify({ listing, found })}`);
  }
  console.log(`files: ${listing.entries.length} entries; search (${found.engine}): ok`);

  // Git: the app's folder made a repository, and its files staged.
  const before = await owner.git.status({ id: appService.id });
  await owner.git.init({ id: appService.id });
  const staged = await owner.git.stage({ id: appService.id, paths: [] });
  if (!before.available || before.repo || staged.branch !== "main" || staged.files.length === 0) {
    throw new Error(`git: ${JSON.stringify({ before, staged })}`);
  }
  console.log(`git: ${staged.files.length} files staged on ${staged.branch}`);

  // A backup: sealed with a passphrase, listed, and downloadable.
  await owner.backups.setPassphrase({ passphrase: "smoke passphrase" });
  const backup = await owner.backups.create();
  const backupsState = await owner.backups.get();
  const download = await owner.backups.download({ name: backup.name });
  if (
    !backupsState.backups.some((b) => b.name === backup.name) ||
    Buffer.from(download.content, "base64").length !== backup.size
  ) {
    throw new Error(`backups: ${JSON.stringify({ backup, backupsState })}`);
  }
  console.log(
    `backups: ${backup.name.replace(/-\d{8}-\d{6}/, "-<time>")} (${backup.engineVersion})`,
  );
  await until("a deployment's events", () =>
    seen.some((e) => e.type === "deployment.state_changed" && e.state === "running"),
  );

  // What the desktop app does with an app: group it, rename it, change its settings, delete it.
  const group = await owner.categories.create({ name: "Smoke", color: "indigo" });
  const moved = await owner.projects.update({
    id: nodeApp.id,
    name: "Renamed",
    categoryId: group.id,
  });
  if (moved.name !== "Renamed" || moved.categoryId !== group.id)
    throw new Error("update didn't stick");
  const serviceId = moved.services[0].id;
  await owner.services
    .setEnv({
      id: serviceId,
      vars: [
        { key: "GREETING", value: null, secret: false },
        { key: "TOKEN", value: "s3cret", secret: true },
      ],
    })
    .then(
      () => {
        throw new Error("a plain setting sent without a value was accepted");
      },
      () => {},
    );
  await owner.services.setEnv({
    id: serviceId,
    vars: [{ key: "TOKEN", value: "s3cret", secret: true }],
  });
  const env = await owner.services.env({ id: serviceId });
  if (env.length !== 1 || env[0].value !== "s3cret")
    throw new Error(`settings: ${JSON.stringify(env)}`);
  await owner.categories.delete({ id: group.id });
  if ((await owner.projects.get({ id: nodeApp.id })).categoryId !== null) {
    throw new Error("deleting a group didn't ungroup its apps");
  }
  await owner.projects.delete({ id: nodeApp.id });
  deployed.splice(deployed.indexOf(serviceId), 1);
  if ((await owner.projects.list()).some((p) => p.id === nodeApp.id))
    throw new Error("not deleted");
  await until(
    "the group and project events",
    () =>
      ["created", "removed"].every((change) =>
        seen.some((e) => e.type === "category.changed" && e.change === change),
      ) && seen.some((e) => e.type === "project.changed" && e.change === "removed"),
  );

  // A teammate joins with an invite, is listed, and is removed again.
  const viewer = (await owner.roles.list()).find((r) => r.name === "Viewer");
  const invite = await owner.invites.create({ roleIds: [viewer.id] });
  const member = await client.invites.redeem({
    code: invite.code,
    displayName: "Teammate",
    device: { name: "smoke-2", platform: process.platform },
  });
  const team = await owner.members.list();
  if (!team.some((m) => m.id === member.userId && m.roleIds.includes(viewer.id))) {
    throw new Error(`members: ${JSON.stringify(team)}`);
  }
  await owner.members.remove({ userId: member.userId });
  await until("the team events", () =>
    ["members", "invites"].every((change) =>
      seen.some((e) => e.type === "team.changed" && e.change === change),
    ),
  );
  if ((await owner.audit.list({ limit: 1 }))[0]?.action !== "member.removed") {
    throw new Error("the audit log missed the removal");
  }

  watching.abort();
  await reading;
  console.log(`groups, edits, settings, delete, team and ${seen.length} live events: ok`);

  const status = execFileSync(bin, ["status", "--pipe", enginePipe], { encoding: "utf8" });
  if (!/running/.test(status)) throw new Error(`selfhost status said:\n${status}`);
  console.log("selfhost status: running");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(`--- engine log ---\n${fs.readFileSync(logFile, "utf8").slice(-6000)}`);
  process.exitCode = 1;
} finally {
  await stopEverything();
}

/** Add the folder as an app, wait until it runs, and check what it answers. */
async function deploy(folder, expected) {
  const found = await owner.projects.detect({ path: folder });
  const project = await owner.projects.create({
    name: found.suggestedName,
    path: folder,
    plan: found.plan,
    env: [{ key: "GREETING", value: "smoke", secret: false }],
  });
  const until = Date.now() + 5 * 60_000;
  while (Date.now() < until) {
    const service = (await owner.projects.get({ id: project.id })).services[0];
    if (service && !deployed.includes(service.id)) deployed.push(service.id);
    const state = service?.latestDeployment?.state;
    if (state === "failed") {
      throw new Error(`${found.plan.detector} failed: ${service.latestDeployment.error}`);
    }
    if (state === "running") {
      const text = (await (await fetch(service.url)).text()).trim();
      if (text !== expected) throw new Error(`${service.url} answered ${JSON.stringify(text)}`);
      console.log(`${found.plan.detector}: ${service.url} answered`);
      return project;
    }
    await sleep(1000);
  }
  throw new Error(`${found.plan.detector} didn't run in 5 minutes`);
}

/** Wait (up to 30 s) until the check passes. */
async function until(what, check) {
  const end = Date.now() + 30_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`No ${what} in 30 s`);
    await sleep(100);
  }
}

/** Stop the apps, the engine, then the supervisor: every process run from this copy. */
async function stopEverything() {
  try {
    for (const id of deployed) await owner.services.stop({ id });
    if (owner) await owner.system.shutdown();
  } catch {
    // Already down; the sweep below stops what's left.
  }
  await sleep(1500);
  if (process.platform === "win32") {
    const script = `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith('${tmp}', 'OrdinalIgnoreCase') } | Stop-Process -Force`;
    execFileSync("powershell", ["-NoProfile", "-Command", script], { stdio: "ignore" });
  } else {
    try {
      execFileSync("pkill", ["-f", tmp], { stdio: "ignore" });
    } catch {
      // Nothing left.
    }
  }
  fs.closeSync(log);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
