import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

/**
 * The installed app runs its engine from a copy per version, outside the app's own folder
 * (ADR-0057). The engine and the supervisor outlive the app, and an update must not touch them:
 * Windows' installer stops every process running from the install folder (which would stop every
 * app the supervisor runs), and an AppImage's folder is gone once the app quits.
 */

/** Where engine copies live: next to the engine's data, but never in a roaming profile. */
export function defaultEngineHome(facts: {
  platform: string;
  env: Record<string, string | undefined>;
  homedir: string;
}): string {
  const { platform, env, homedir } = facts;
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? path.win32.join(homedir, "AppData", "Local");
    return path.win32.join(local, "SelfHost Helper", "engine");
  }
  if (platform === "darwin") {
    return path.posix.join(homedir, "Library", "Application Support", "SelfHost Helper", "engine");
  }
  const xdg = env.XDG_DATA_HOME ?? path.posix.join(homedir, ".local", "share");
  return path.posix.join(xdg, "selfhost-helper", "engine");
}

/** A version as a folder name: plain characters only (it comes from the app's own version). */
export function versionFolder(version: string): string {
  if (!/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(version)) {
    throw new Error(`Not a version: ${JSON.stringify(version)}`);
  }
  return version;
}

export interface PrepareOptions {
  /** The engine shipped in the app (`resources/selfhost`). */
  source: string;
  /** {@link defaultEngineHome}. */
  home: string;
  version: string;
  /** Checks a copy's files; resolves with what's wrong (`verifyEngine`). */
  verify: (root: string) => Promise<string | undefined>;
}

const tempName = (kind: string) => `.${kind}-${crypto.randomBytes(6).toString("hex")}`;

/**
 * Copy the shipped engine to `home/<version>` unless a good copy is already there, and check it.
 * The copy is made in a temporary folder and renamed into place, so a half-done copy (the app
 * closed, a full disk) is never used. It's thousands of files, which an antivirus may scan one by
 * one: everything here is asynchronous, so the app's window never waits for it. A damaged copy is replaced once. Resolves with the copy's
 * folder, or with what's wrong when even a fresh copy fails the check (the app itself is damaged).
 */
export async function prepareEngineCopy(
  opts: PrepareOptions,
): Promise<{ ok: true; root: string; copied: boolean } | { ok: false; problem: string }> {
  const root = path.join(opts.home, versionFolder(opts.version));
  if (fs.existsSync(root)) {
    if (!(await opts.verify(root))) return { ok: true, root, copied: false };
    // Damaged (an antivirus removed a file, a disk error): set it aside and copy again.
    if (!(await setAside(opts.home, root))) {
      return { ok: false, problem: `the copy in ${root} is damaged and in use` };
    }
  }
  await fsp.mkdir(opts.home, { recursive: true });
  const temp = path.join(opts.home, tempName("partial"));
  try {
    await fsp.cp(opts.source, temp, { recursive: true, verbatimSymlinks: true, force: true });
    await fsp.rename(temp, root);
  } catch (error) {
    await fsp.rm(temp, { recursive: true, force: true });
    // Another start of the app made it at the same moment: use theirs.
    if (!fs.existsSync(root)) throw error;
  }
  const problem = await opts.verify(root);
  return problem ? { ok: false, problem } : { ok: true, root, copied: true };
}

/**
 * Rename a folder out of the way, then delete it. On Windows the rename fails as a whole while a
 * program in it runs (a supervisor from an older version), so a folder in use is left alone
 * instead of half-deleted. Returns whether it went.
 */
async function setAside(home: string, dir: string): Promise<boolean> {
  const trash = path.join(home, tempName("trash"));
  try {
    await fsp.rename(dir, trash);
  } catch {
    return false;
  }
  await fsp.rm(trash, { recursive: true, force: true });
  return true;
}

/**
 * The executables of this user's running programs, to tell which copies are in use. On Windows
 * the rename in {@link setAside} already fails for those, so nothing is needed there.
 */
export function runningExecutables(platform: string = process.platform): string[] {
  if (platform === "linux") {
    const found: string[] = [];
    for (const pid of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        found.push(fs.readlinkSync(`/proc/${pid}/exe`));
      } catch {
        // Another user's process, or gone.
      }
    }
    return found;
  }
  if (platform === "darwin") {
    // `comm` is the executable's full path on macOS.
    const out = execFileSync("ps", ["-axo", "comm="], { encoding: "utf8", timeout: 10_000 });
    return out.split("\n").map((line) => line.trim());
  }
  return [];
}

/**
 * Remove older copies: all but `current` and the most recent other one (a login agent may still
 * start that one before the app first opens after an update), and never one a program runs from
 * (a supervisor started by an older engine outlives updates, ADR-0013). Leftovers that can't go
 * yet stay; the next start tries again.
 */
export async function pruneEngineCopies(
  home: string,
  current: string,
  running: () => string[] = runningExecutables,
): Promise<string[]> {
  let names: string[];
  try {
    names = await fsp.readdir(home);
  } catch {
    return [];
  }
  const removed: string[] = [];
  const others: { name: string; mtime: number }[] = [];
  for (const name of names) {
    const dir = path.join(home, name);
    if (name.startsWith(".partial-") || name.startsWith(".trash-")) {
      // Left by a copy or a removal that didn't finish.
      try {
        await fsp.rm(dir, { recursive: true, force: true });
        removed.push(name);
      } catch {
        // In use: next time.
      }
      continue;
    }
    if (name === current || name.startsWith(".")) continue;
    try {
      if (fs.statSync(dir).isDirectory()) others.push({ name, mtime: fs.statSync(dir).mtimeMs });
    } catch {
      // Gone meanwhile.
    }
  }
  others.sort((a, b) => b.mtime - a.mtime);
  const old = others.slice(1);
  if (old.length === 0) return removed;
  const executables = running();
  for (const { name } of old) {
    const dir = path.join(home, name) + path.sep;
    if (executables.some((exe) => exe.startsWith(dir))) continue;
    if (await setAside(home, path.join(home, name))) removed.push(name);
  }
  return removed;
}
