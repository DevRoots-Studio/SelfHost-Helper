import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import {
  createLocalDaemonClient,
  defaultLocalPipePath,
  downloadEngine,
  fetchLatestEngine,
  isNewer,
} from "@selfhost/client-sdk/node";
import { loadDaemonConfig } from "@selfhost/daemon/run";
import { SupervisorClient } from "@selfhost/driver-native";
import { installLayout, type InstallLayout } from "./layout.js";
import { privateLog, registerLogin, run, unregisterLogin } from "./login.js";
import { addUninstallEntry, removeUninstallEntry, setUserPath } from "./windows.js";

/**
 * `selfhost start | stop | install | uninstall` (ADR-0059): the engine installs itself per user,
 * starts at login, and runs in the background. Nothing here needs an administrator.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function thisLayout(): InstallLayout {
  return installLayout({ platform: process.platform, env: process.env, homedir: os.homedir() });
}

/** Whether something accepts connections on the engine's pipe or socket. */
export function pipeAnswers(endpoint: string, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(endpoint);
    const done = (answer: boolean) => {
      socket.destroy();
      resolve(answer);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** The last lines of the engine's log, to say why it didn't start. */
function logTail(file: string, lines = 20): string {
  try {
    return fs.readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
  } catch {
    return "(no log)";
  }
}

/**
 * Start the engine in the background unless it's running: `exe serve`, detached, writing to its
 * log. Resolves once it answers; false if it was already running.
 */
export async function startEngine(opts: {
  exe: string;
  logFile: string;
  pipe?: string;
  timeoutMs?: number;
}): Promise<boolean> {
  const pipe = opts.pipe ?? defaultLocalPipePath();
  if (await pipeAnswers(pipe)) return false;
  privateLog(opts.logFile);
  const log = fs.openSync(opts.logFile, "a", 0o600);
  fs.writeSync(log, `\n--- starting the engine at ${new Date().toISOString()} ---\n`);
  let exited: number | null | undefined;
  let failed: Error | undefined;
  try {
    const child = spawn(opts.exe, ["serve"], {
      detached: true,
      stdio: ["ignore", log, log],
      windowsHide: true,
    });
    child.once("exit", (code) => (exited = code));
    child.once("error", (error) => (failed = error));
    child.unref();
  } finally {
    fs.closeSync(log);
  }
  const deadline = Date.now() + (opts.timeoutMs ?? 60_000);
  while (Date.now() < deadline) {
    await sleep(250);
    if (failed) throw new Error(`Couldn't run ${opts.exe}: ${failed.message}`);
    if (await pipeAnswers(pipe)) return true;
    // Exit code 0: another engine was starting at the same moment and won; it counts if it answers.
    if (exited !== undefined && exited !== 0) {
      throw new Error(`The engine stopped (code ${exited}):\n${logTail(opts.logFile)}`);
    }
  }
  throw new Error(`The engine didn't answer in time:\n${logTail(opts.logFile)}`);
}

/** Ask the engine to stop (ADR-0058) and wait until it has. False if it wasn't running. */
export async function stopEngine(pipe = defaultLocalPipePath(), timeoutMs = 30_000) {
  if (!(await pipeAnswers(pipe))) return false;
  await createLocalDaemonClient(pipe).system.shutdown();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await pipeAnswers(pipe))) return true;
    await sleep(250);
  }
  throw new Error("The engine didn't stop in time");
}

const runWithEnv = (command: string, args: readonly string[], env: Record<string, string>) =>
  new Promise<void>((resolve, reject) => {
    const child = spawn(command, [...args], {
      env: { ...process.env, ...env },
      stdio: "ignore",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}`)),
    );
  });

/**
 * Install this executable for this user: copy it into place (stopping an engine that runs from
 * the old copy; on Windows a running copy is moved aside, since it can't be replaced), start it
 * at login, put it on PATH (Windows), and start it.
 */
export async function install(version: string): Promise<void> {
  const layout = thisLayout();
  const self = path.resolve(process.execPath);
  if (self !== path.resolve(layout.exe)) {
    if (await stopEngine()) console.log("Stopped the engine that was running.");
    fs.mkdirSync(layout.dir, { recursive: true });
    const old = `${layout.exe}.old`;
    fs.rmSync(old, { force: true });
    if (fs.existsSync(layout.exe)) fs.renameSync(layout.exe, old);
    fs.copyFileSync(self, layout.exe);
    if (process.platform !== "win32") fs.chmodSync(layout.exe, 0o755);
    try {
      fs.rmSync(old, { force: true });
    } catch {
      // Still running (a supervisor from before keeps the apps up); the next install removes it.
    }
  }
  console.log(`Installed ${layout.exe} (${version})`);

  try {
    const where = await registerLogin({
      platform: process.platform,
      home: os.homedir(),
      layout,
      pathEnv: process.env.PATH ?? "",
      ...(process.env.SystemRoot && { systemRoot: process.env.SystemRoot }),
    });
    console.log(`Starts when you log in (${where})`);
  } catch (error) {
    // A server or container without a user session (no `systemd --user`): it still runs, and
    // whatever starts programs there can run `selfhost serve`.
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`It won't start by itself when you log in: ${reason}`);
  }
  if (process.platform === "win32") {
    await setUserPath(layout.dir, true, runWithEnv);
    await addUninstallEntry(layout, version, run);
    console.log("Added to your PATH (new terminals) and to Settings → Apps");
  } else if (!(process.env.PATH ?? "").split(path.delimiter).includes(layout.dir)) {
    console.log(`Add ${layout.dir} to your PATH to run "selfhost" from any terminal.`);
  }

  const started = await startEngine({ exe: layout.exe, logFile: layout.logFile });
  console.log(started ? "The engine is running." : "The engine was already running.");
  console.log('Run "selfhost pair" for the code that makes you its owner.');
}

/**
 * Remove the engine: stop it and every app it runs, stop starting it at login, and delete the
 * executable. The data folder stays (apps, settings, backups), for a later install.
 */
export async function uninstall(): Promise<void> {
  const layout = thisLayout();
  if (await stopEngine()) console.log("Stopped the engine.");
  try {
    const supervisor = await SupervisorClient.connect(loadDaemonConfig().supervisorPipe);
    for (const p of await supervisor.list()) {
      await supervisor.stop(p.id, 10_000).catch(() => {});
    }
    const pid = supervisor.supervisorPid;
    supervisor.close();
    if (pid) process.kill(pid, "SIGTERM");
    console.log("Stopped the apps and the supervisor.");
  } catch {
    // No supervisor running.
  }
  await unregisterLogin({ platform: process.platform, home: os.homedir() });
  if (process.platform === "win32") {
    await setUserPath(layout.dir, false, runWithEnv).catch(() => {});
    await removeUninstallEntry(run);
  }
  removeExecutable(layout);
  console.log(`Uninstalled. Your apps' data stays in ${layout.dataDir}.`);
}

function removeExecutable(layout: InstallLayout): void {
  const running = path.resolve(process.execPath) === path.resolve(layout.exe);
  if (process.platform === "win32" && running) {
    // A running program can't delete itself on Windows: a hidden cmd does once this one exits.
    const quote = (p: string) => `"${p}"`;
    const script =
      `ping -n 3 127.0.0.1 >nul & del /f /q ${quote(layout.exe)} ${quote(`${layout.exe}.old`)}` +
      ` & rmdir ${quote(layout.dir)}`;
    spawn("cmd.exe", ["/d", "/c", script], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      windowsVerbatimArguments: true,
    }).unref();
    return;
  }
  fs.rmSync(layout.exe, { force: true });
  fs.rmSync(`${layout.exe}.old`, { force: true });
}

/**
 * Update the installed engine to the newest release: its list of files must carry the release
 * key's signature, and the download must match the list. The new executable is checked
 * (`--version`) before it replaces the old one; the engine restarts on it, and the apps keep
 * running under the supervisor meanwhile. Resolves with whether there was a newer version.
 */
export async function update(
  version: string,
  releaseKey: string | undefined,
  opts: { check?: boolean } = {},
): Promise<boolean> {
  if (!releaseKey) {
    throw new Error("This build can't update itself: it wasn't built with the release key.");
  }
  const layout = thisLayout();
  if (!fs.existsSync(layout.exe)) {
    throw new Error('The engine isn\'t installed. Run "selfhost install" first.');
  }
  const current = installedVersion(layout.exe) ?? version;
  // A mirror (or a test's server) can stand in for GitHub; what it serves must still be signed.
  const releases = process.env.SELFHOST_RELEASES_URL?.replace(/\/+$/, "");
  const latest = await fetchLatestEngine(
    releaseKey,
    ...(releases ? [`${releases}/latest/download`] : []),
  );
  if (!isNewer(latest.version, current)) {
    console.log(`The engine is up to date (${current}).`);
    return false;
  }
  if (opts.check) {
    console.log(`Version ${latest.version} is available (this is ${current}).`);
    return true;
  }
  console.log(`Downloading ${latest.version}…`);
  // On Windows, programs are found by their extension.
  const next = layout.exe.replace(/(\.exe)?$/, process.platform === "win32" ? ".new.exe" : ".new");
  await downloadEngine(
    latest,
    next,
    releases ? { base: `${releases}/download/v${latest.version}` } : {},
  );
  if (installedVersion(next) !== latest.version) {
    fs.rmSync(next, { force: true });
    throw new Error(`The downloaded engine doesn't run here, so ${current} stays.`);
  }
  const wasRunning = await stopEngine();
  const old = `${layout.exe}.old`;
  try {
    fs.rmSync(old, { force: true });
  } catch {
    // Still running from an earlier update; renaming over it below would fail too.
  }
  fs.renameSync(layout.exe, fs.existsSync(old) ? `${old}-${Date.now()}` : old);
  fs.renameSync(next, layout.exe);
  console.log(`Updated to ${latest.version}.`);
  if (wasRunning) {
    await startEngine({ exe: layout.exe, logFile: layout.logFile });
    console.log("The engine is running again.");
  }
  try {
    fs.rmSync(old, { force: true });
  } catch {
    // The supervisor from before still runs from it (Windows); the next update removes it.
  }
  return true;
}

/** What `exe --version` says, or undefined if it doesn't run. */
function installedVersion(exe: string): string | undefined {
  try {
    return execFileSync(exe, ["--version"], { encoding: "utf8", timeout: 30_000 }).trim();
  } catch {
    return undefined;
  }
}
