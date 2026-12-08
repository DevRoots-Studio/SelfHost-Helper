import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installLayout } from "./layout.js";
import {
  launchdPlist,
  registerLogin,
  runKeyCommand,
  systemdUnit,
  unregisterLogin,
  type Run,
} from "./login.js";
import { uninstallEntry, userPathScript } from "./windows.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-install-test-"));
afterEach(() => fs.rmSync(path.join(tmp, "home"), { recursive: true, force: true }));

describe("installLayout", () => {
  it("installs per user on Windows, outside the roaming profile", () => {
    const layout = installLayout({
      platform: "win32",
      env: {
        LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local",
        APPDATA: "C:\\Users\\ada\\AppData\\Roaming",
      },
      homedir: "C:\\Users\\ada",
    });
    expect(layout.exe).toBe(
      "C:\\Users\\ada\\AppData\\Local\\Programs\\SelfHost Engine\\selfhost.exe",
    );
    expect(layout.logFile).toBe(
      "C:\\Users\\ada\\AppData\\Roaming\\SelfHost Helper\\daemon\\engine.log",
    );
  });

  it("installs in ~/.local/bin on macOS and Linux", () => {
    const mac = installLayout({ platform: "darwin", env: {}, homedir: "/Users/ada" });
    expect(mac.exe).toBe("/Users/ada/.local/bin/selfhost");
    expect(mac.logFile).toBe(
      "/Users/ada/Library/Application Support/SelfHost Helper/daemon/engine.log",
    );
    const linux = installLayout({ platform: "linux", env: {}, homedir: "/home/ada" });
    expect(linux.exe).toBe("/home/ada/.local/bin/selfhost");
    expect(linux.logFile).toBe("/home/ada/.local/share/selfhost-helper/daemon/engine.log");
  });
});

describe("starting at login", () => {
  const layout = installLayout({ platform: "linux", env: {}, homedir: "/home/a b" });

  it("starts the engine without a window on Windows", () => {
    expect(
      runKeyCommand(
        "C:\\Users\\ada\\AppData\\Local\\Programs\\SelfHost Engine\\selfhost.exe",
        "C:\\WINDOWS",
      ),
    ).toBe(
      '"C:\\WINDOWS\\System32\\conhost.exe" --headless "C:\\Users\\ada\\AppData\\Local\\Programs\\SelfHost Engine\\selfhost.exe" start',
    );
  });

  it("runs selfhost serve from launchd and systemd, logging to the engine's log", () => {
    const plist = launchdPlist({ layout, pathEnv: "/usr/bin:/a&b" });
    expect(plist).toContain(
      "<string>/home/a b/.local/bin/selfhost</string>\n    <string>serve</string>",
    );
    expect(plist).toContain("<string>/usr/bin:/a&amp;b</string>");
    const unit = systemdUnit({ layout, pathEnv: "/usr/bin:/100%" });
    expect(unit).toContain('ExecStart="/home/a b/.local/bin/selfhost" serve');
    expect(unit).toContain('Environment="PATH=/usr/bin:/100%%"');
    expect(unit).toContain("Restart=on-failure");
  });

  it("writes and enables the systemd unit, and removes it again", async () => {
    const home = path.join(tmp, "home");
    const calls: string[] = [];
    const exec: Run = async (command, args) => void calls.push([command, ...args].join(" "));
    const linuxLayout = { ...layout, logFile: path.join(home, "engine.log") };
    const where = await registerLogin(
      { platform: "linux", home, layout: linuxLayout, pathEnv: "/usr/bin" },
      exec,
    );
    expect(fs.readFileSync(where, "utf8")).toContain("serve");
    if (process.platform !== "win32") {
      expect((fs.statSync(linuxLayout.logFile).mode & 0o777).toString(8)).toBe("600");
    }
    expect(calls).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user enable selfhost-engine.service",
    ]);
    await unregisterLogin({ platform: "linux", home }, exec);
    expect(fs.existsSync(where)).toBe(false);
  });

  it("sets the Run key on Windows", async () => {
    const calls: string[][] = [];
    const exec: Run = async (command, args) => void calls.push([command, ...args]);
    const winLayout = installLayout({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\L", APPDATA: "C:\\R" },
      homedir: "C:\\U",
    });
    await registerLogin(
      { platform: "win32", home: "C:\\U", layout: winLayout, pathEnv: "", systemRoot: "C:\\W" },
      exec,
    );
    expect(calls[0]).toEqual([
      "reg",
      "add",
      "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
      "/v",
      "SelfHost Engine",
      "/t",
      "REG_SZ",
      "/d",
      '"C:\\W\\System32\\conhost.exe" --headless "C:\\L\\Programs\\SelfHost Engine\\selfhost.exe" start',
      "/f",
    ]);
  });
});

describe("Windows extras", () => {
  it("adds and removes the folder in the user's PATH without quoting it", () => {
    expect(userPathScript(true)).toContain("$d = $env:SELFHOST_INSTALL_DIR");
    expect(userPathScript(true)).toContain("+ $d");
    expect(userPathScript(false)).not.toContain("+ $d");
  });

  it("lists the engine in Settings → Apps with an uninstall command", () => {
    const layout = installLayout({
      platform: "win32",
      env: { LOCALAPPDATA: "C:\\L" },
      homedir: "C:\\U",
    });
    expect(uninstallEntry(layout, "1.1.0")).toContainEqual([
      "UninstallString",
      "REG_SZ",
      '"C:\\L\\Programs\\SelfHost Engine\\selfhost.exe" uninstall',
    ]);
  });
});
