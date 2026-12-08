import path from "node:path";
import { defaultDataDir } from "@selfhost/contracts";

/**
 * Where the engine installs, per user (ADR-0059): it runs this person's apps with their tools,
 * files and keychain, so it never needs an administrator.
 *
 * - Windows: `%LOCALAPPDATA%\Programs\SelfHost Engine\selfhost.exe`, added to the user's PATH.
 * - macOS and Linux: `~/.local/bin/selfhost`, the per-user programs folder most shells already
 *   have on PATH.
 *
 * The engine's log is `engine.log` in its data folder, readable by this user only: it can hold
 * the owner setup code.
 */
export interface InstallLayout {
  dir: string;
  exe: string;
  dataDir: string;
  logFile: string;
}

export interface LayoutFacts {
  platform: string;
  env: Record<string, string | undefined>;
  homedir: string;
}

export function installLayout(facts: LayoutFacts): InstallLayout {
  const { platform, env, homedir } = facts;
  const p = platform === "win32" ? path.win32 : path.posix;
  const dataDir = defaultDataDir({ platform, env, homedir });
  const logFile = p.join(dataDir, "engine.log");
  if (platform === "win32") {
    const local = env.LOCALAPPDATA ?? p.join(homedir, "AppData", "Local");
    const dir = p.join(local, "Programs", "SelfHost Engine");
    return { dir, exe: p.join(dir, "selfhost.exe"), dataDir, logFile };
  }
  const dir = p.join(homedir, ".local", "bin");
  return { dir, exe: p.join(dir, "selfhost"), dataDir, logFile };
}
