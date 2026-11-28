import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface FindOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Folders searched after PATH (defaults to {@link wellKnownDirs}). */
  extraDirs?: readonly string[];
  isFile?: (file: string) => boolean;
}

/**
 * Folders tools are commonly installed to but that may be missing from the daemon's PATH — a
 * service started at login often gets a reduced one, the classic "git not found" (10-toolchain).
 */
export function wellKnownDirs(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string[] {
  if (platform === "win32") {
    const programFiles = env.ProgramFiles ?? "C:\\Program Files";
    const local = env.LOCALAPPDATA ?? path.win32.join(home, "AppData", "Local");
    const roaming = env.APPDATA ?? path.win32.join(home, "AppData", "Roaming");
    return [
      path.win32.join(programFiles, "Git", "cmd"),
      path.win32.join(programFiles, "GitHub CLI"),
      path.win32.join(programFiles, "Docker", "Docker", "resources", "bin"),
      path.win32.join(programFiles, "nodejs"),
      path.win32.join(programFiles, "Tailscale"),
      path.win32.join(local, "Microsoft", "WinGet", "Links"),
      path.win32.join(local, "pnpm"),
      path.win32.join(roaming, "npm"),
      path.win32.join(home, ".bun", "bin"),
      path.win32.join(home, "scoop", "shims"),
    ];
  }
  const common = [
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    path.posix.join(home, ".local", "bin"),
    path.posix.join(home, ".bun", "bin"),
    path.posix.join(home, ".local", "share", "pnpm"),
  ];
  if (platform === "darwin") {
    return [
      "/opt/homebrew/bin",
      ...common,
      "/Applications/Docker.app/Contents/Resources/bin",
      "/Applications/Tailscale.app/Contents/MacOS",
    ];
  }
  return [...common, "/snap/bin", "/home/linuxbrew/.linuxbrew/bin"];
}

function defaultIsFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Absolute path of an executable on PATH or in a well-known folder, or undefined. */
export function findExecutable(name: string, opts: FindOptions = {}): string | undefined {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const isFile = opts.isFile ?? defaultIsFile;
  const p = platform === "win32" ? path.win32 : path.posix;
  const pathVar = (platform === "win32" ? (env.Path ?? env.PATH) : env.PATH) ?? "";
  const dirs = [
    ...pathVar.split(platform === "win32" ? ";" : ":").filter(Boolean),
    ...(opts.extraDirs ?? wellKnownDirs(platform, env)),
  ];
  // Windows runs only files with an executable extension; a bare name is never one.
  const extensions =
    platform === "win32"
      ? (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
          .split(";")
          .filter(Boolean)
          .map((e) => e.toLowerCase())
      : [""];
  const seen = new Set<string>();
  for (const raw of dirs) {
    const dir = raw.replace(/^"(.*)"$/, "$1");
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const ext of extensions) {
      const file = p.join(dir, name + ext);
      if (isFile(file)) return file;
    }
  }
  return undefined;
}
