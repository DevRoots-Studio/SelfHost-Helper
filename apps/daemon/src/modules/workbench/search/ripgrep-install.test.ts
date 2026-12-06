import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  RIPGREP_DIGESTS,
  installRipgrep,
  ripgrepExecutable,
  ripgrepTarget,
} from "./ripgrep-install.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-rg-install-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("ripgrepTarget", () => {
  it("names a pinned build for every computer the app runs on", () => {
    for (const [platform, arch] of [
      ["linux", "x64"],
      ["linux", "arm64"],
      ["darwin", "x64"],
      ["darwin", "arm64"],
      ["win32", "x64"],
      ["win32", "arm64"],
    ]) {
      const target = ripgrepTarget(platform!, arch!);
      expect(target, `${platform} ${arch}`).toBeDefined();
      expect(RIPGREP_DIGESTS[target!]).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(ripgrepTarget("freebsd", "x64")).toBeUndefined();
  });
});

describe("installRipgrep", () => {
  // A release archive like ripgrep's: <folder>/rg inside a .tar.gz.
  const platform = process.platform === "win32" ? "win32" : "linux";
  const triple = ripgrepTarget(platform, "x64")!;
  const stage = path.join(tmp, "stage", `ripgrep-9.9.9-${triple}`);
  fs.mkdirSync(stage, { recursive: true });
  fs.writeFileSync(ripgrepExecutable(stage, platform), "#!/bin/sh\necho fake rg\n");
  const archive = path.join(tmp, `ripgrep-9.9.9-${triple}.tar.gz`);
  spawnSync("tar", ["-czf", archive, "-C", path.join(tmp, "stage"), `ripgrep-9.9.9-${triple}`]);
  const bytes = fs.readFileSync(archive);
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  let downloads = 0;
  const fakeFetch = (async () => {
    downloads++;
    return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
  }) as unknown as typeof fetch;
  const opts = {
    dir: path.join(tmp, "tools"),
    version: "9.9.9",
    platform,
    arch: "x64",
    fetch: fakeFetch,
    signal: AbortSignal.timeout(30_000),
    log: () => {},
  };

  it.skipIf(process.platform === "win32")("installs the checked archive once", async () => {
    const exe = await installRipgrep({ ...opts, digests: { [triple]: digest } });
    expect(exe).toBe(ripgrepExecutable(path.join(tmp, "tools", "9.9.9"), platform));
    expect(fs.readFileSync(exe, "utf8")).toContain("fake rg");
    await installRipgrep({ ...opts, digests: { [triple]: digest } });
    expect(downloads).toBe(1);
  });

  it("refuses an archive that doesn't match the pinned digest", async () => {
    await expect(
      installRipgrep({
        ...opts,
        dir: path.join(tmp, "other"),
        digests: { [triple]: "0".repeat(64) },
      }),
    ).rejects.toThrow();
    expect(fs.existsSync(path.join(tmp, "other", "9.9.9"))).toBe(false);
  });
});
