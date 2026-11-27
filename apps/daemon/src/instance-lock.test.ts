import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOCK_FILE, acquireDataDirLock, isListening } from "./instance-lock.js";

describe("acquireDataDirLock", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-lock-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("locks and releases", () => {
    const release = acquireDataDirLock(dir);
    expect(fs.readFileSync(path.join(dir, LOCK_FILE), "utf8")).toBe(String(process.pid));
    release();
    expect(fs.existsSync(path.join(dir, LOCK_FILE))).toBe(false);
  });

  it("refuses while another live process holds the lock", () => {
    // The parent of this test process is alive for sure.
    fs.writeFileSync(path.join(dir, LOCK_FILE), String(process.ppid));
    expect(() => acquireDataDirLock(dir)).toThrow(/already using/);
  });

  it("takes over a lock left by a dead process", () => {
    const dead = spawnSync(process.execPath, ["-e", "process.exit(0)"]).pid!;
    fs.writeFileSync(path.join(dir, LOCK_FILE), String(dead));
    const release = acquireDataDirLock(dir);
    expect(fs.readFileSync(path.join(dir, LOCK_FILE), "utf8")).toBe(String(process.pid));
    release();
  });
});

describe("isListening", () => {
  it("detects a live socket and a missing one", async () => {
    const unique = `selfhost-lock-test-${process.pid}-${Date.now()}`;
    const socketPath =
      process.platform === "win32"
        ? `\\\\.\\pipe\\${unique}`
        : path.join(os.tmpdir(), `${unique}.sock`);
    expect(await isListening(socketPath)).toBe(false);
    const server = net.createServer((s) => s.destroy());
    await new Promise<void>((r) => server.listen(socketPath, r));
    try {
      expect(await isListening(socketPath)).toBe(true);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
