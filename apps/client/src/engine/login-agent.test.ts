import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  LAUNCHD_LABEL,
  START_ENGINE_FLAG,
  SYSTEMD_UNIT,
  launchdPlist,
  pipeAnswers,
  registerLoginAgent,
  systemdUnit,
  type AgentEngine,
} from "./login-agent.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-login-agent-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const engine = (home: string): AgentEngine => ({
  node: "/opt/SelfHost Helper/resources/selfhost/node",
  entry: "/opt/SelfHost Helper/resources/selfhost/daemon/dist/main.js",
  logFile: path.join(home, "logs", "engine.log"),
  pathEnv: "/usr/local/bin:/usr/bin",
});

describe("login agent files", () => {
  it("runs the bundled engine from launchd, restarted only after a crash", () => {
    const plist = launchdPlist({ ...engine("/Users/abo"), entry: "/A & B/main.js" });
    expect(plist).toContain(`<string>${LAUNCHD_LABEL}</string>`);
    expect(plist).toContain("<string>/A &amp; B/main.js</string>");
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
    expect(plist).toMatch(/<key>SuccessfulExit<\/key>\s*<false\/>/);
  });

  it("quotes paths with spaces in the systemd unit, and escapes its specifiers", () => {
    const unit = systemdUnit({ ...engine("/home/abo"), pathEnv: "/bin:/100%" });
    expect(unit).toContain(
      'ExecStart="/opt/SelfHost Helper/resources/selfhost/node" "/opt/SelfHost Helper/resources/selfhost/daemon/dist/main.js"',
    );
    expect(unit).toContain('Environment="PATH=/bin:/100%%"');
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("WantedBy=default.target");
  });
});

describe("registerLoginAgent", () => {
  const never = () => {
    throw new Error("not Windows");
  };

  it("writes the launchd agent on macOS, and keeps the log private", async () => {
    const home = path.join(tmp, "mac");
    const result = await registerLoginAgent({
      platform: "darwin",
      home,
      engine: engine(home),
      setWindowsLoginItem: never,
    });
    const file = path.join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
    expect(result).toEqual({ registered: true, where: file });
    expect(fs.readFileSync(file, "utf8")).toBe(launchdPlist(engine(home)));
    if (process.platform !== "win32") {
      expect(fs.statSync(engine(home).logFile).mode & 0o777).toBe(0o600);
    }
  });

  it("writes and enables the systemd unit on Linux, reloading only when it changed", async () => {
    const home = path.join(tmp, "linux");
    const calls: string[] = [];
    const run = async (command: string, args: readonly string[]) => {
      calls.push([command, ...args].join(" "));
    };
    const deps = {
      platform: "linux" as const,
      home,
      engine: engine(home),
      setWindowsLoginItem: never,
      run,
    };
    expect((await registerLoginAgent(deps)).registered).toBe(true);
    expect(fs.existsSync(path.join(home, ".config", "systemd", "user", SYSTEMD_UNIT))).toBe(true);
    expect(calls).toEqual([
      "systemctl --user daemon-reload",
      `systemctl --user enable ${SYSTEMD_UNIT}`,
    ]);
    calls.length = 0;
    await registerLoginAgent(deps);
    expect(calls).toEqual([`systemctl --user enable ${SYSTEMD_UNIT}`]);
  });

  it("says why when systemd isn't there", async () => {
    const home = path.join(tmp, "no-systemd");
    const result = await registerLoginAgent({
      platform: "linux",
      home,
      engine: engine(home),
      setWindowsLoginItem: never,
      run: () => Promise.reject(new Error("spawn systemctl ENOENT")),
    });
    expect(result).toMatchObject({ registered: false, reason: expect.stringMatching(/ENOENT/) });
  });

  it("registers nothing for an AppImage, which runs from a temporary mount", async () => {
    const home = path.join(tmp, "appimage");
    const result = await registerLoginAgent({
      platform: "linux",
      home,
      engine: engine(home),
      appImage: "/home/abo/SelfHost-Helper.AppImage",
      setWindowsLoginItem: never,
    });
    expect(result.registered).toBe(false);
    expect(fs.existsSync(path.join(home, ".config"))).toBe(false);
  });

  it("uses the app itself with --start-engine on Windows", async () => {
    let args: readonly string[] = [];
    const result = await registerLoginAgent({
      platform: "win32",
      home: tmp,
      engine: engine(tmp),
      setWindowsLoginItem: (a) => (args = a),
    });
    expect(result.registered).toBe(true);
    expect(args).toEqual([START_ENGINE_FLAG]);
  });
});

describe("pipeAnswers", () => {
  it("is true while something listens, and false after", async () => {
    if (process.platform === "win32") return; // a socket file path; pipes are covered elsewhere
    const socket = path.join(tmp, "s.sock");
    const server = net.createServer((c) => c.end());
    await new Promise<void>((r) => server.listen(socket, r));
    expect(await pipeAnswers(socket)).toBe(true);
    await new Promise<void>((r) => server.close(() => r()));
    expect(await pipeAnswers(socket)).toBe(false);
  });
});
