import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Cloudflared, cloudflaredAsset } from "./cloudflared.js";

describe("cloudflaredAsset", () => {
  it("picks Cloudflare's release file for each platform", () => {
    expect(cloudflaredAsset("win32", "x64")).toEqual({
      name: "cloudflared-windows-amd64.exe",
      archive: false,
    });
    expect(cloudflaredAsset("linux", "arm64")).toEqual({
      name: "cloudflared-linux-arm64",
      archive: false,
    });
    expect(cloudflaredAsset("darwin", "arm64")).toEqual({
      name: "cloudflared-darwin-arm64.tgz",
      archive: true,
    });
  });

  it("knows when there is none", () => {
    expect(cloudflaredAsset("win32", "arm64")).toBeUndefined();
    expect(cloudflaredAsset("freebsd", "x64")).toBeUndefined();
    expect(cloudflaredAsset("linux", "mips")).toBeUndefined();
  });
});

describe("quickConfig", () => {
  it("writes a config without ingress rules, so --url decides where the tunnel goes", () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-cf-"));
    try {
      const file = new Cloudflared({ dataDir }).quickConfig();
      expect(file.startsWith(dataDir)).toBe(true);
      expect(fs.readFileSync(file, "utf8")).not.toContain("ingress");
    } finally {
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
