import { describe, expect, it } from "vitest";
import { cloudflaredAsset } from "./cloudflared.js";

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
