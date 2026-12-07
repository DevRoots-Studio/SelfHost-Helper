import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { promisify } from "node:util";

/**
 * Starting the engine when this person logs in (ADR-0014, ADR-0055), so apps set to start with
 * the computer come back after a reboot without anyone opening the app:
 *
 * - macOS: a launchd user agent running the bundled Node and daemon, restarted if it crashes.
 * - Linux (deb, rpm): a `systemd --user` unit doing the same.
 * - Windows: the app itself, from the user's Run key with `--start-engine`: it starts the engine
 *   and quits without a window. Node is a console program, so running it at login directly would
 *   leave a console window open, and logon tasks need administrator rights to create.
 *
 * An AppImage runs from a temporary mount, so there's nothing stable to register: the app starts
 * the engine when it opens, as before.
 */

/** The flag the login item passes: start the engine, then quit, with no window. */
export const START_ENGINE_FLAG = "--start-engine";

export const LAUNCHD_LABEL = "com.selfhosthelper.engine";
export const SYSTEMD_UNIT = "selfhost-helper-engine.service";

export interface AgentEngine {
  /** The bundled Node. */
  node: string;
  /** The bundled daemon's main.js. */
  entry: string;
  /** The engine's log (the same one the app writes when it starts the engine). */
  logFile: string;
  /** PATH for the engine, so it finds the same tools as when the app starts it. */
  pathEnv: string;
}

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** launchd user agent: runs at login, restarted only after a crash (not after a clean exit). */
export function launchdPlist(e: AgentEngine): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(e.node)}</string>
    <string>${xml(e.entry)}</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(e.pathEnv)}</string>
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
  <string>${xml(e.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(e.logFile)}</string>
</dict>
</plist>
`;
}

/** One systemd word: quoted, with its quotes, backslashes and specifiers escaped. */
const systemdWord = (s: string) =>
  `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;

/** `systemd --user` unit: started at login, restarted only after a crash. */
export function systemdUnit(e: AgentEngine): string {
  return `[Unit]
Description=SelfHost Helper engine

[Service]
ExecStart=${systemdWord(e.node)} ${systemdWord(e.entry)}
Environment=${systemdWord(`PATH=${e.pathEnv}`)}
Restart=on-failure
RestartSec=5
StandardOutput=append:${e.logFile.replace(/%/g, "%%")}
StandardError=append:${e.logFile.replace(/%/g, "%%")}

[Install]
WantedBy=default.target
`;
}

export interface LoginAgentDeps {
  platform: NodeJS.Platform;
  home: string;
  engine: AgentEngine;
  /** Set when running as an AppImage: nothing stable to register. */
  appImage?: string;
  /** Windows: register the Run key (Electron's app.setLoginItemSettings). */
  setWindowsLoginItem(args: readonly string[]): void;
  /** Runs a command (systemctl); test seam. */
  run?: (command: string, args: readonly string[]) => Promise<void>;
}

export type LoginAgentResult =
  { registered: true; where: string } | { registered: false; reason: string };

const execFileAsync = promisify(execFile);
const defaultRun = async (command: string, args: readonly string[]) => {
  await execFileAsync(command, [...args], { timeout: 15_000 });
};

/** Write `text` to `file` unless it's already exactly that. Returns whether it changed. */
function writeIfChanged(file: string, text: string): boolean {
  try {
    if (fs.readFileSync(file, "utf8") === text) return false;
  } catch {
    // not there yet
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o644 });
  return true;
}

/**
 * The log can hold the owner setup code: this user only, before launchd or systemd create it
 * readable by everyone.
 */
function privateLog(file: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.closeSync(fs.openSync(file, "a", 0o600));
  fs.chmodSync(file, 0o600);
}

/**
 * Register (or bring up to date) this user's login agent. Idempotent: run on every start, so an
 * update that moved the engine rewrites it. Registering never starts a second engine now; the
 * agent first runs at the next login.
 */
export async function registerLoginAgent(deps: LoginAgentDeps): Promise<LoginAgentResult> {
  const { platform, home, engine } = deps;
  if (platform === "win32") {
    deps.setWindowsLoginItem([START_ENGINE_FLAG]);
    return { registered: true, where: "the Run key" };
  }
  if (platform === "darwin") {
    privateLog(engine.logFile);
    const file = path.join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
    writeIfChanged(file, launchdPlist(engine));
    return { registered: true, where: file };
  }
  if (platform === "linux") {
    if (deps.appImage) {
      return {
        registered: false,
        reason: "an AppImage has no fixed place to start the engine from",
      };
    }
    privateLog(engine.logFile);
    const file = path.join(home, ".config", "systemd", "user", SYSTEMD_UNIT);
    const changed = writeIfChanged(file, systemdUnit(engine));
    const run = deps.run ?? defaultRun;
    try {
      if (changed) await run("systemctl", ["--user", "daemon-reload"]);
      await run("systemctl", ["--user", "enable", SYSTEMD_UNIT]);
    } catch (error) {
      return {
        registered: false,
        reason: `systemctl --user didn't take it: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    return { registered: true, where: file };
  }
  return { registered: false, reason: `nothing to register on ${platform}` };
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
