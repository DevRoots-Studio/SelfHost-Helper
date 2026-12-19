import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EngineManifest } from "@selfhost/client-sdk/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EngineInstaller,
  bundledEngineLeftovers,
  retireBundledEngine,
  type Run,
} from "./engine-install.js";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-engine-install-"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const manifest: EngineManifest = { format: 1, version: "1.2.0", files: {} };

describe("EngineInstaller", () => {
  it("downloads the engine, runs its install, and cleans up the download", async () => {
    const exe = path.join(dir, "bin", "selfhost");
    let downloaded = "";
    const run = vi.fn<Run>(async (file, args) => {
      expect(fs.existsSync(file)).toBe(true);
      expect(args).toEqual(["install"]);
      fs.mkdirSync(path.dirname(exe), { recursive: true });
      fs.copyFileSync(file, exe);
      return "Installed";
    });
    const installer = new EngineInstaller({
      releaseKey: "key",
      exe,
      latest: async () => manifest,
      download: async (_m, file) => {
        downloaded = file;
        fs.writeFileSync(file, "engine");
      },
      run,
    });
    expect(installer.canInstall).toBe(true);
    await Promise.all([installer.install(), installer.install()]);
    expect(run).toHaveBeenCalledTimes(1); // concurrent calls share one install
    expect(fs.readFileSync(exe, "utf8")).toBe("engine");
    expect(fs.existsSync(downloaded)).toBe(false);
    expect(installer.installing).toBe(false);
  });

  it("says which step failed", async () => {
    const exe = path.join(dir, "selfhost");
    const base = { releaseKey: "key", exe, latest: async () => manifest };
    await expect(
      new EngineInstaller({
        ...base,
        latest: async () => {
          throw new Error("engine.json isn't signed with the release key");
        },
      }).install(),
    ).rejects.toThrow(/release: engine\.json isn't signed/);
    await expect(
      new EngineInstaller({
        ...base,
        download: async () => {
          throw new Error("doesn't match the release's list");
        },
      }).install(),
    ).rejects.toThrow(/download the engine: .*doesn't match/);
    await expect(
      new EngineInstaller({
        ...base,
        download: async (_m, file) => fs.writeFileSync(file, ""),
        run: async () => "",
      }).install(),
    ).rejects.toThrow(/isn't there/);
  });

  it("won't install without the release key", async () => {
    const installer = new EngineInstaller({ releaseKey: "", exe: path.join(dir, "selfhost") });
    expect(installer.canInstall).toBe(false);
    await expect(installer.install()).rejects.toThrow(/can't install/);
  });

  it("asks an older engine to update itself", async () => {
    const exe = path.join(dir, "selfhost");
    fs.writeFileSync(exe, "");
    const run = vi.fn<Run>(async () => "Updated");
    const installer = new EngineInstaller({ releaseKey: "key", exe, run });
    expect(await installer.updateIfOlder("1.2.0", "1.2.0")).toBe(false);
    expect(await installer.updateIfOlder("1.2.0", "1.3.0")).toBe(false);
    expect(await installer.updateIfOlder("1.2.0", null)).toBe(false);
    expect(await installer.updateIfOlder("1.2.0", "1.1.0")).toBe(true);
    expect(run).toHaveBeenCalledExactlyOnceWith(exe, ["update"]);
  });
});

describe("updateIfStale", () => {
  it("updates an installed engine older than the app, even one that can't start", async () => {
    const exe = path.join(dir, "selfhost");
    fs.writeFileSync(exe, "");
    const run = vi.fn<Run>(async (_command, args) => (args[0] === "--version" ? "1.1.0\n" : ""));
    const installer = new EngineInstaller({ releaseKey: "key", exe, run });
    expect(await installer.updateIfStale("1.1.1")).toBe(true);
    expect(run.mock.calls).toEqual([
      [exe, ["--version"]],
      [exe, ["update"]],
    ]);
  });

  it("leaves a current engine, a missing one and one that doesn't run", async () => {
    const exe = path.join(dir, "selfhost");
    const run = vi.fn<Run>(async () => "1.1.1");
    const installer = new EngineInstaller({ releaseKey: "key", exe, run });
    expect(await installer.updateIfStale("1.1.1")).toBe(false); // missing
    expect(run).not.toHaveBeenCalled();
    fs.writeFileSync(exe, "");
    expect(await installer.updateIfStale("1.1.1")).toBe(false); // current
    run.mockRejectedValueOnce(new Error("bad exe"));
    expect(await installer.updateIfStale("1.2.0")).toBe(false); // doesn't run
    expect(run).not.toHaveBeenCalledWith(exe, ["update"]);
  });
});

describe("v1.0.0's engine leftovers", () => {
  it("are where v1.0.0 put them", () => {
    expect(
      bundledEngineLeftovers({
        platform: "win32",
        env: { LOCALAPPDATA: "C:\\L" },
        homedir: "C:\\U",
      }),
    ).toEqual({ copies: "C:\\L\\SelfHost Helper\\engine" });
    expect(bundledEngineLeftovers({ platform: "linux", env: {}, homedir: "/home/a" })).toEqual({
      copies: "/home/a/.local/share/selfhost-helper/engine",
      unit: "/home/a/.config/systemd/user/selfhost-helper-engine.service",
    });
  });

  it("are removed: the copies and the login start (Linux)", async () => {
    const facts = { platform: "linux", env: {}, homedir: dir };
    const left = bundledEngineLeftovers(facts);
    fs.mkdirSync(path.join(left.copies, "1.0.0"), { recursive: true });
    fs.mkdirSync(path.dirname(left.unit!), { recursive: true });
    fs.writeFileSync(left.unit!, "[Service]");
    const run = vi.fn<Run>(async () => "");
    await retireBundledEngine(facts, run);
    expect(fs.existsSync(left.copies)).toBe(false);
    expect(fs.existsSync(left.unit!)).toBe(false);
    expect(run).toHaveBeenCalledWith("systemctl", [
      "--user",
      "disable",
      "selfhost-helper-engine.service",
    ]);
    // Nothing left: nothing to do.
    await expect(retireBundledEngine(facts, run)).resolves.toBeUndefined();
  });

  it("leave the installed engine's launchd agent alone (macOS, same name)", async () => {
    const facts = { platform: "darwin", env: {}, homedir: dir };
    const left = bundledEngineLeftovers(facts);
    fs.mkdirSync(path.dirname(left.plist!), { recursive: true });
    fs.writeFileSync(left.plist!, "<string>/Users/a/.local/bin/selfhost</string>");
    await retireBundledEngine(facts, async () => "");
    expect(fs.existsSync(left.plist!)).toBe(true);
    fs.writeFileSync(left.plist!, `<string>${left.copies}/1.0.0/node</string>`);
    await retireBundledEngine(facts, async () => "");
    expect(fs.existsSync(left.plist!)).toBe(false);
  });
});
