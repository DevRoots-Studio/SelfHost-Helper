// Runs the compiled engine (bin/selfhost) the way a user's computer does, and checks it works:
// it starts, a Node app and a static site deploy and answer (the supervisor and the static file
// server are the same executable), and the command line talks to it. CI runs this on Windows,
// macOS and Linux after `compile` (ADR-0059). It stops everything it started.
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
fs.copyFileSync(path.join(engine, "bin", exe), bin);

const id = crypto.randomBytes(4).toString("hex");
const pipe = (name) =>
  process.platform === "win32"
    ? `\\\\.\\pipe\\selfhost-smoke-${id}-${name}`
    : path.join(tmp, `${name}.sock`);
// In CI, the native addons' packages are moved out of node_modules until the engine answers: it
// must use the copies it embedded. On CI's machine the build's node_modules is still there, so an
// engine that loads an addon from it (as v1.1.0's did with SQLite) passes here and fails on every
// user's computer.
const store = path.resolve(engine, "../../node_modules/.pnpm");
const hidden = process.env.CI
  ? fs
      .readdirSync(store)
      .filter((name) => /^(better-sqlite3|@napi-rs\+keyring)/.test(name))
      .map((name) => path.join(store, name))
  : [];
for (const dir of hidden) fs.renameSync(dir, `${dir}.smoke-hidden`);
const unhide = () => {
  for (const dir of hidden.splice(0)) fs.renameSync(`${dir}.smoke-hidden`, dir);
};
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
  if (hidden.length > 0)
    console.log(`started without the build's addons (${hidden.length} packages hidden)`);
  unhide();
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

  await deploy(app, "hello smoke");
  await deploy(site, "<h1>static site</h1>");

  const status = execFileSync(bin, ["status", "--pipe", enginePipe], { encoding: "utf8" });
  if (!/running/.test(status)) throw new Error(`selfhost status said:\n${status}`);
  console.log("selfhost status: running");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error(`--- engine log ---\n${fs.readFileSync(logFile, "utf8").slice(-6000)}`);
  process.exitCode = 1;
} finally {
  unhide();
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
      return;
    }
    await sleep(1000);
  }
  throw new Error(`${found.plan.detector} didn't run in 5 minutes`);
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
