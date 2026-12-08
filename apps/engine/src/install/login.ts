import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { InstallLayout } from "./layout.js";

/**
 * Starting the engine when this person logs in (ADR-0055, ADR-0059), so apps set to start with
 * the computer come back after a reboot without anyone opening the desktop app:
 *
 * - Windows: a value in the user's Run key. `selfhost.exe` is a console program, so it runs
 *   inside `conhost.exe --headless`, which gives it a console without a window; it starts the
 *   engine in the background (`selfhost start`) and exits.
 * - macOS: a launchd user agent running `selfhost serve`, restarted if it crashes.
 * - Linux: a `systemd --user` unit doing the same.
 *
 * Registering is idempotent, and an engine that finds another one running exits with code 0, so
 * none of these restart it in a loop.
 */

export const RUN_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
export const RUN_VALUE = "SelfHost Engine";
export const LAUNCHD_LABEL = "com.selfhosthelper.engine";
export const SYSTEMD_UNIT = "selfhost-engine.service";

export interface LoginFacts {
  platform: NodeJS.Platform;
  home: string;
  layout: InstallLayout;
  /** PATH for the engine, so it finds the same tools as from a terminal. */
  pathEnv: string;
  /** Windows' folder (`%SystemRoot%`), for conhost.exe. */
  systemRoot?: string;
}

/** The Run key's command: the engine started in the background, with no window. */
export function runKeyCommand(exe: string, systemRoot = "C:\\Windows"): string {
  const conhost = path.win32.join(systemRoot, "System32", "conhost.exe");
  return `"${conhost}" --headless "${exe}" start`;
}

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** launchd user agent: runs at login, restarted only after a crash (not after a clean exit). */
export function launchdPlist(f: Pick<LoginFacts, "layout" | "pathEnv">): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(f.layout.exe)}</string>
    <string>serve</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(f.pathEnv)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${xml(f.layout.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(f.layout.logFile)}</string>
</dict>
</plist>
`;
}

/** One systemd word: quoted, with its quotes, backslashes and specifiers escaped. */
const systemdWord = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;

/** `systemd --user` unit: started at login, restarted only after a crash. */
export function systemdUnit(f: Pick<LoginFacts, "layout" | "pathEnv">): string {
  const log = f.layout.logFile.replace(/%/g, "%%");
  return `[Unit]
Description=SelfHost Helper engine

[Service]
ExecStart=${systemdWord(f.layout.exe)} serve
Environment=${systemdWord(`PATH=${f.pathEnv}`)}
Restart=on-failure
RestartSec=5
StandardOutput=append:${log}
StandardError=append:${log}

[Install]
WantedBy=default.target
`;
}

export type Run = (command: string, args: readonly string[]) => Promise<void>;

const execFileAsync = promisify(execFile);
export const run: Run = async (command, args) => {
  await execFileAsync(command, [...args], { timeout: 30_000, windowsHide: true });
};

const plistFile = (home: string) =>
  path.join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
const unitFile = (home: string) => path.join(home, ".config", "systemd", "user", SYSTEMD_UNIT);
const launchdDomain = () => `gui/${os.userInfo().uid}`;

/**
 * The log can hold the owner setup code: this user only, before launchd or systemd create it
 * readable by everyone.
 */
export function privateLog(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.closeSync(fs.openSync(file, "a", 0o600));
  if (process.platform !== "win32") fs.chmodSync(file, 0o600);
}

/** Register the login start. Resolves with where it went. */
export async function registerLogin(f: LoginFacts, exec: Run = run): Promise<string> {
  if (f.platform === "win32") {
    const command = runKeyCommand(f.layout.exe, f.systemRoot);
    await exec("reg", ["add", RUN_KEY, "/v", RUN_VALUE, "/t", "REG_SZ", "/d", command, "/f"]);
    return `${RUN_KEY}\\${RUN_VALUE}`;
  }
  privateLog(f.layout.logFile);
  if (f.platform === "darwin") {
    const file = plistFile(f.home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, launchdPlist(f), { mode: 0o644 });
    // Replace a loaded agent (an older install), then load this one; it starts the engine now.
    await exec("launchctl", ["bootout", `${launchdDomain()}/${LAUNCHD_LABEL}`]).catch(() => {});
    await exec("launchctl", ["bootstrap", launchdDomain(), file]);
    return file;
  }
  if (f.platform === "linux") {
    const file = unitFile(f.home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, systemdUnit(f), { mode: 0o644 });
    await exec("systemctl", ["--user", "daemon-reload"]);
    await exec("systemctl", ["--user", "enable", SYSTEMD_UNIT]);
    return file;
  }
  throw new Error(`Starting at login isn't supported on ${f.platform}`);
}

/** Remove the login start; nothing happens for what isn't there. */
export async function unregisterLogin(
  f: Pick<LoginFacts, "platform" | "home">,
  exec: Run = run,
): Promise<void> {
  if (f.platform === "win32") {
    await exec("reg", ["delete", RUN_KEY, "/v", RUN_VALUE, "/f"]).catch(() => {});
  } else if (f.platform === "darwin") {
    await exec("launchctl", ["bootout", `${launchdDomain()}/${LAUNCHD_LABEL}`]).catch(() => {});
    fs.rmSync(plistFile(f.home), { force: true });
  } else if (f.platform === "linux") {
    await exec("systemctl", ["--user", "disable", SYSTEMD_UNIT]).catch(() => {});
    fs.rmSync(unitFile(f.home), { force: true });
    await exec("systemctl", ["--user", "daemon-reload"]).catch(() => {});
  }
}
