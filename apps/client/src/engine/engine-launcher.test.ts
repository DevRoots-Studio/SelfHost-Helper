import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EngineLauncher,
  EngineStartError,
  launchPlan,
  tail,
  withoutInheritedFds,
} from "./engine-launcher.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-launcher-"));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A spawn stand-in: returns a child that can be made to exit or fail. */
function fakeSpawn() {
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
  const spawn = vi.fn(() => child) as unknown as typeof import("node:child_process").spawn;
  return { spawn, child, calls: spawn as unknown as ReturnType<typeof vi.fn> };
}

const plan = () => ({ command: "node", args: ["main.js"], env: {} });

describe("EngineLauncher", () => {
  it("can't start without a plan", async () => {
    const launcher = new EngineLauncher({
      plan: () => undefined,
      logFile: path.join(dir, "engine.log"),
      probe: async () => false,
    });
    expect(launcher.canStart).toBe(false);
    await expect(launcher.start()).rejects.toBeInstanceOf(EngineStartError);
  });

  it("doesn't spawn when the engine already answers", async () => {
    const { spawn, calls } = fakeSpawn();
    const launcher = new EngineLauncher({
      plan,
      logFile: path.join(dir, "engine.log"),
      probe: async () => true,
      spawn,
    });
    await launcher.start();
    expect(calls).not.toHaveBeenCalled();
  });

  it("spawns once for concurrent starts and waits until the engine answers", async () => {
    const { spawn, calls, child } = fakeSpawn();
    let up = false;
    const launcher = new EngineLauncher({
      plan,
      logFile: path.join(dir, "logs", "engine.log"),
      probe: async () => up,
      spawn,
    });
    const a = launcher.start();
    const b = launcher.start();
    expect(launcher.starting).toBe(true);
    setTimeout(() => (up = true), 300);
    await Promise.all([a, b]);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(calls.mock.calls[0]?.[2]).toMatchObject({ detached: true, windowsHide: true });
    expect(child.unref).toHaveBeenCalled();
    expect(launcher.starting).toBe(false);
    expect(fs.readFileSync(path.join(dir, "logs", "engine.log"), "utf8")).toContain(
      "starting the engine",
    );
  });

  it("reports an early exit with the end of the log", async () => {
    const { spawn, child } = fakeSpawn();
    const logFile = path.join(dir, "engine.log");
    const launcher = new EngineLauncher({ plan, logFile, probe: async () => false, spawn });
    const started = launcher.start();
    setTimeout(() => {
      fs.appendFileSync(logFile, "Error: Another SelfHost Helper daemon is already using …\n");
      child.emit("exit", 1, null);
    }, 50);
    await expect(started).rejects.toThrow(/exit code 1[\s\S]*already using/);
  });

  it("runs beforeStart first, and doesn't spawn when it started the engine", async () => {
    const { spawn, calls } = fakeSpawn();
    let up = false;
    const beforeStart = vi.fn(async () => {
      up = true; // as `selfhost update` does when the engine was running
    });
    const launcher = new EngineLauncher({
      plan,
      logFile: path.join(dir, "engine.log"),
      probe: async () => up,
      beforeStart,
      spawn,
    });
    await launcher.start();
    expect(beforeStart).toHaveBeenCalledOnce();
    expect(calls).not.toHaveBeenCalled();
  });

  it("starts anyway when beforeStart fails", async () => {
    const { spawn, calls, child } = fakeSpawn();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const launcher = new EngineLauncher({
      plan,
      logFile: path.join(dir, "engine.log"),
      probe: async () => false,
      beforeStart: async () => {
        throw new Error("offline");
      },
      spawn,
    });
    const started = launcher.start();
    setTimeout(() => child.emit("exit", 1, null), 50);
    await expect(started).rejects.toThrow(/exit code 1/);
    expect(calls).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith("offline");
    error.mockRestore();
  });

  it("says Node.js is needed when the command is missing", async () => {
    const { spawn, child } = fakeSpawn();
    const launcher = new EngineLauncher({
      plan,
      logFile: path.join(dir, "engine.log"),
      probe: async () => false,
      spawn,
    });
    const started = launcher.start();
    setTimeout(() => child.emit("error", Object.assign(new Error("spawn"), { code: "ENOENT" })));
    await expect(started).rejects.toThrow(/needs Node\.js/);
  });

  it("gives up after the timeout", async () => {
    const { spawn } = fakeSpawn();
    const launcher = new EngineLauncher({
      plan,
      logFile: path.join(dir, "engine.log"),
      probe: async () => false,
      spawn,
      timeoutMs: 300,
    });
    await expect(launcher.start()).rejects.toThrow(/didn't answer/);
  });

  it("starts a real process that keeps running on its own", async () => {
    // A tiny "engine": listens on a socket, which is what the probe checks.
    const sock =
      process.platform === "win32"
        ? `\\\\.\\pipe\\selfhost-launcher-test-${process.pid}`
        : path.join(dir, "engine.sock");
    const script = path.join(dir, "engine.mjs");
    fs.writeFileSync(
      script,
      `import net from "node:net";
       import fs from "node:fs";
       fs.writeFileSync(process.argv[3], String(process.pid));
       console.log("hello from the engine");
       net.createServer((s) => s.end()).listen(process.argv[2]);
       setTimeout(() => process.exit(0), 20000);`,
    );
    const pidFile = path.join(dir, "engine.pid");
    const probe = () =>
      new Promise<boolean>((resolve) => {
        const s = net.connect(sock);
        s.once("connect", () => (s.destroy(), resolve(true)));
        s.once("error", () => resolve(false));
      });
    const logFile = path.join(dir, "engine.log");
    const launcher = new EngineLauncher({
      plan: () => ({ command: process.execPath, args: [script, sock, pidFile], env: process.env }),
      logFile,
      probe,
    });
    try {
      await launcher.start();
      expect(await probe()).toBe(true);
      await vi.waitFor(() => expect(tail(logFile)).toContain("hello from the engine"));
    } finally {
      // Only the process this test started.
      if (fs.existsSync(pidFile)) process.kill(Number(fs.readFileSync(pidFile, "utf8")));
    }
  });
});

describe("launchPlan", () => {
  const entry = () => {
    const file = path.join(dir, "main.js");
    fs.writeFileSync(file, "");
    return file;
  };

  it("runs the daemon entry with Node, listening where the client looks", () => {
    const daemonEntry = entry();
    const result = launchPlan({
      env: { PATH: "/bin", ELECTRON_RUN_AS_NODE: "1", SELFHOST_LISTEN: "tcp:1" },
      localEndpoint: "/run/default.sock",
      defaultEndpoint: "/run/default.sock",
      daemonEntry,
    });
    expect(result).toEqual({
      command: "node",
      args: [daemonEntry],
      env: { PATH: "/bin", SELFHOST_LISTEN: "pipe:/run/default.sock" },
    });
  });

  it("runs an installed app's engine, once it's installed", () => {
    const exe = path.join(dir, "selfhost");
    const base = { env: {}, localEndpoint: "/run/a.sock", defaultEndpoint: "/run/a.sock" };
    expect(launchPlan({ ...base, engineExe: exe })).toBeUndefined();
    fs.writeFileSync(exe, "");
    expect(launchPlan({ ...base, engineExe: exe })).toEqual({
      command: exe,
      args: ["serve"],
      env: { SELFHOST_LISTEN: "pipe:/run/a.sock" },
    });
    // A developer's override still wins.
    const daemonEntry = entry();
    expect(
      launchPlan({ ...base, env: { SELFHOST_DAEMON_ENTRY: daemonEntry }, engineExe: exe })?.args,
    ).toEqual([daemonEntry]);
  });

  it("is undefined when the daemon isn't built", () => {
    expect(
      launchPlan({
        env: {},
        localEndpoint: "a",
        defaultEndpoint: "a",
        daemonEntry: path.join(dir, "missing.js"),
      }),
    ).toBeUndefined();
  });

  it("won't put this user's real data behind a custom pipe", () => {
    const daemonEntry = entry();
    const base = { localEndpoint: "/tmp/custom.sock", defaultEndpoint: "/run/d.sock", daemonEntry };
    expect(launchPlan({ ...base, env: {} })).toBeUndefined();
    expect(launchPlan({ ...base, env: { SELFHOST_DATA_DIR: dir } })?.env).toMatchObject({
      SELFHOST_DATA_DIR: dir,
      SELFHOST_LISTEN: "pipe:/tmp/custom.sock",
    });
  });

  it("honours SELFHOST_DAEMON_NODE and SELFHOST_DAEMON_ENTRY", () => {
    const custom = entry();
    expect(
      launchPlan({
        env: { SELFHOST_DAEMON_NODE: "/opt/node", SELFHOST_DAEMON_ENTRY: custom },
        localEndpoint: "a",
        defaultEndpoint: "a",
        daemonEntry: undefined,
      }),
    ).toMatchObject({ command: "/opt/node", args: [custom] });
  });
});

describe("withoutInheritedFds", () => {
  it("runs as is on Windows", () => {
    expect(withoutInheritedFds("node", ["main.js"], "win32", () => true)).toEqual({
      command: "node",
      args: ["main.js"],
    });
  });

  it("runs as is when there's no bash", () => {
    expect(withoutInheritedFds("node", ["main.js"], "linux", () => false)).toEqual({
      command: "node",
      args: ["main.js"],
    });
  });

  it.skipIf(process.platform === "win32")("leaves the engine only stdin, stdout and stderr", () => {
    // The parent holds fd 40 open without close-on-exec, like Chromium's descriptors. bash opens
    // it (a high number, so it can't be one Node opens for itself), then runs the parent.
    const listFds = `console.log(require("fs").readdirSync(process.platform === "linux" ? "/proc/self/fd" : "/dev/fd").join(","))`;
    const wrapped = withoutInheritedFds(process.execPath, ["-e", listFds]);
    const parent = `
        const { spawnSync } = require("child_process");
        const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).stdout.trim();
        console.log(JSON.stringify({
          direct: run(process.execPath, ["-e", ${JSON.stringify(listFds)}]),
          wrapped: run(${JSON.stringify(wrapped.command)}, ${JSON.stringify(wrapped.args)}),
        }));`;
    const result = spawnSync(
      wrapped.command,
      ["-c", 'exec 40</dev/null; exec "$@"', "parent", process.execPath, "-e", parent],
      { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
    );
    const fds = JSON.parse(result.stdout) as Record<"direct" | "wrapped", string>;
    // The leak this guards against. (On macOS libuv already spawns with close-on-exec as the
    // default, so a direct child is clean there too.)
    if (process.platform === "linux") expect(fds.direct.split(",")).toContain("40");
    expect(fds.wrapped.split(",")).not.toContain("40");
  });
});
