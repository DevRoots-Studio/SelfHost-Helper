import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  downloadEngine,
  engineFileName,
  fetchLatestEngine,
  isNewer,
  platformKey,
  type EngineManifest,
} from "@selfhost/client-sdk/node";

/**
 * The engine is installed apart from this app (ADR-0059): one executable per user, which starts
 * itself at login. The app installs it when it's missing, from the Latest release's engine list
 * (signed with the release key, whose public half is built into installed apps), and asks it to
 * update itself when it's older than the app.
 */

const execFileAsync = promisify(execFile);

/** Runs a program to its end; resolves with its output. Test seam. */
export type Run = (command: string, args: readonly string[]) => Promise<string>;

const defaultRun: Run = async (command, args) => {
  // windowsHide: the engine is a console program; no window flashes up.
  const { stdout, stderr } = await execFileAsync(command, [...args], {
    timeout: 120_000,
    windowsHide: true,
    encoding: "utf8",
  });
  return `${stdout}${stderr}`;
};

export interface EngineInstallerDeps {
  /** The release key's public half (PEM); empty in builds made without it. */
  releaseKey: string;
  /** The installed engine's executable; installing puts it there. */
  exe: string;
  run?: Run;
  /** The Latest release's checked list. Test seam. */
  latest?: () => Promise<EngineManifest>;
  /** Downloads this computer's engine from the list into a file. Test seam. */
  download?: (manifest: EngineManifest, file: string) => Promise<void>;
}

export class EngineInstallError extends Error {
  override readonly name = "EngineInstallError";
}

export class EngineInstaller {
  #pending: Promise<void> | undefined;

  constructor(private readonly deps: EngineInstallerDeps) {}

  /** Whether this app can install the engine: it knows the release key to check it against. */
  get canInstall(): boolean {
    return this.deps.releaseKey !== "";
  }

  get installing(): boolean {
    return this.#pending !== undefined;
  }

  /**
   * Download the newest engine, then run its `install`: it copies itself into place, registers
   * to start at login and starts. Concurrent calls share one install.
   */
  install(): Promise<void> {
    this.#pending ??= this.#install().finally(() => (this.#pending = undefined));
    return this.#pending;
  }

  async #install(): Promise<void> {
    if (!this.canInstall) {
      throw new EngineInstallError("This build of the app can't install the engine.");
    }
    // A mirror can stand in for GitHub (as for `selfhost update`); what it serves must be signed.
    const releases = process.env.SELFHOST_RELEASES_URL?.replace(/\/+$/, "");
    let manifest: EngineManifest;
    try {
      manifest = await (
        this.deps.latest ??
        (() =>
          fetchLatestEngine(
            this.deps.releaseKey,
            ...(releases ? [`${releases}/latest/download`] : []),
          ))
      )();
    } catch (error) {
      throw new EngineInstallError(`Couldn't get the engine's release: ${message(error)}`);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-engine-"));
    try {
      const file = path.join(dir, engineFileName(manifest.version, platformKey()));
      try {
        const base = releases ? { base: `${releases}/download/v${manifest.version}` } : {};
        await (this.deps.download ?? ((m, f) => downloadEngine(m, f, base)))(manifest, file);
      } catch (error) {
        throw new EngineInstallError(`Couldn't download the engine: ${message(error)}`);
      }
      try {
        await (this.deps.run ?? defaultRun)(file, ["install"]);
      } catch (error) {
        throw new EngineInstallError(`The engine didn't install: ${message(error)}`);
      }
      if (!fs.existsSync(this.deps.exe)) {
        throw new EngineInstallError(
          `The engine said it installed, but ${this.deps.exe} isn't there.`,
        );
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  /**
   * After this app updated, the engine may be older: ask it to update itself (from the same
   * signed list). Resolves with whether it ran; failures are the caller's to log.
   */
  async updateIfOlder(appVersion: string, engineVersion: string | null): Promise<boolean> {
    if (!engineVersion || !isNewer(appVersion, engineVersion)) return false;
    if (!fs.existsSync(this.deps.exe)) return false;
    await (this.deps.run ?? defaultRun)(this.deps.exe, ["update"]);
    return true;
  }

  /**
   * Before starting the installed engine: update it first when it's older than this app. An engine
   * that can't start (1.1.0 couldn't) never answers to be asked once running, but its `--version`
   * and `update` still work. Resolves with whether it ran; failures are the caller's to log.
   */
  async updateIfStale(appVersion: string): Promise<boolean> {
    if (!fs.existsSync(this.deps.exe)) return false;
    let installed: string;
    try {
      installed = (await (this.deps.run ?? defaultRun)(this.deps.exe, ["--version"])).trim();
    } catch {
      return false; // the start says why it doesn't run
    }
    return this.updateIfOlder(appVersion, installed);
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * What v1.0.0 set up when it shipped the engine inside the app (ADR-0055, ADR-0057), which the
 * installed engine replaces: the engine's copies, and their start at login.
 */
export function bundledEngineLeftovers(facts: {
  platform: string;
  env: Record<string, string | undefined>;
  homedir: string;
}) {
  const { platform, env, homedir } = facts;
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? path.win32.join(homedir, "AppData", "Local");
    return { copies: path.win32.join(local, "SelfHost Helper", "engine") };
  }
  if (platform === "darwin") {
    return {
      copies: path.posix.join(
        homedir,
        "Library",
        "Application Support",
        "SelfHost Helper",
        "engine",
      ),
      plist: path.posix.join(homedir, "Library", "LaunchAgents", "com.selfhosthelper.engine.plist"),
    };
  }
  const xdg = env.XDG_DATA_HOME ?? path.posix.join(homedir, ".local", "share");
  return {
    copies: path.posix.join(xdg, "selfhost-helper", "engine"),
    unit: path.posix.join(homedir, ".config", "systemd", "user", "selfhost-helper-engine.service"),
  };
}

/**
 * Remove v1.0.0's engine leftovers, best effort: its start at login (on macOS only while the
 * agent still runs the old copy; the installed engine uses the same name), and the copies, which
 * stay while something runs from them (Windows) and go on a later start.
 */
export async function retireBundledEngine(
  facts: { platform: string; env: Record<string, string | undefined>; homedir: string },
  run: Run = defaultRun,
): Promise<void> {
  const left = bundledEngineLeftovers(facts);
  const quietly = async (command: string, args: readonly string[]) => {
    try {
      await run(command, args);
    } catch {
      // not registered
    }
  };
  if (facts.platform === "win32") {
    for (const key of [
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run",
    ]) {
      await quietly("reg", ["delete", key, "/v", "SelfHost Helper engine", "/f"]);
    }
  }
  if (left.plist && readText(left.plist)?.includes(left.copies)) {
    await quietly("launchctl", ["bootout", `gui/${os.userInfo().uid}`, left.plist]);
    fs.rmSync(left.plist, { force: true });
  }
  if (left.unit && fs.existsSync(left.unit)) {
    await quietly("systemctl", ["--user", "disable", path.basename(left.unit)]);
    fs.rmSync(left.unit, { force: true });
    await quietly("systemctl", ["--user", "daemon-reload"]);
  }
  // Moved aside first: on Windows that fails while anything runs from it, where deleting would
  // remove what it can and leave the running engine half its files.
  const retired = `${left.copies}.retired`;
  try {
    if (fs.existsSync(left.copies)) fs.renameSync(left.copies, retired);
    fs.rmSync(retired, { recursive: true, force: true });
  } catch {
    // An engine or supervisor still runs from a copy; a later start removes it.
  }
}

function readText(file: string): string | undefined {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}
