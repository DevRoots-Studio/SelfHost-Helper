import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  dotnetExecutable,
  dotnetRid,
  installedSdks,
  pickSdk,
  sdkMatches,
} from "./dotnet-install.js";
import { DotnetRuntimeProvider } from "./dotnet-runtime.js";

const silent = { signal: new AbortController().signal, log: () => {} };
const RID = dotnetRid(process.platform, process.arch);
const ext = process.platform === "win32" ? "zip" : "tar.gz";

/** A channel's releases.json as Microsoft publishes it (just the fields we read). */
function releases(sdks: { version: string; hash?: string; base?: string }[]) {
  return {
    "channel-version": "8.0",
    releases: [
      {
        "release-version": "8.0.x",
        sdks: sdks.map(({ version, hash = "0".repeat(128), base = "https://example.test" }) => ({
          version,
          files: [
            "linux-x64",
            "linux-arm64",
            "osx-arm64",
            "osx-x64",
            "win-x64",
            "win-arm64",
          ].flatMap((rid) => {
            const archive = rid.startsWith("win") ? "zip" : "tar.gz";
            const other = rid.startsWith("win") ? "exe" : "pkg";
            return [archive, other].map((e) => ({
              rid,
              name: `dotnet-sdk-${rid}.${e}`,
              url: `${base}/Sdk/${version}/dotnet-sdk-${version}-${rid}.${e}`,
              hash,
            }));
          }),
        })),
      },
    ],
  };
}

describe(".NET release metadata", () => {
  const json = releases([
    { version: "8.0.404" },
    { version: "8.0.311" },
    { version: "8.0.110" },
    { version: "8.0.100" },
    { version: "8.0.100-rc.2.23502.2" },
  ]);

  it("picks a channel's newest SDK, or global.json's version within its feature band", () => {
    expect(pickSdk(json, "8.0", "linux-x64")).toMatchObject({
      version: "8.0.404",
      name: "dotnet-sdk-linux-x64.tar.gz",
      url: "https://example.test/Sdk/8.0.404/dotnet-sdk-8.0.404-linux-x64.tar.gz",
    });
    expect(pickSdk(json, "8.0", "win-arm64")?.name).toBe("dotnet-sdk-win-arm64.zip");
    expect(pickSdk(json, "8.0.311", "osx-arm64")?.version).toBe("8.0.311");
    // Not published: the newest later patch of the same band (global.json's default roll-forward).
    expect(pickSdk(json, "8.0.105", "linux-x64")?.version).toBe("8.0.110");
    expect(pickSdk(json, "8.0.200", "linux-x64")).toBeUndefined();
    expect(sdkMatches("8.0.100-rc.2.23502.2", "8.0")).toBe(false);
    expect(dotnetRid("darwin", "arm64")).toBe("osx-arm64");
    expect(() => dotnetRid("aix", "ppc64")).toThrow(/aix ppc64/);
  });
});

/** A local mirror with a fake SDK in the real layout (`dotnet` at the archive's root). */
describe("DotnetRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-dotnet-rt-"));
  let served: Record<string, Buffer | string> = {};
  const server = http.createServer((req, res) => {
    const body = served[req.url ?? ""];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";

  function buildArchive(version: string): Buffer {
    const staging = path.join(tmp, `staging-${version}`);
    fs.mkdirSync(path.join(staging, "sdk", version), { recursive: true });
    fs.writeFileSync(dotnetExecutable(staging), `fake dotnet ${version}`);
    const out = path.join(tmp, `sdk-${version}.${ext}`);
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    const format = process.platform === "win32" ? ["-a", "-cf"] : ["-czf"];
    execFileSync(tar, [...format, out, "-C", staging, "."]);
    return fs.readFileSync(out);
  }

  function serve(version: string, archive: Buffer, hash = crypto.hash("sha512", archive)) {
    served = {
      "/8.0/releases.json": JSON.stringify(releases([{ version, hash, base: mirror }])),
      [`/Sdk/${version}/dotnet-sdk-${version}-${RID}.${ext}`]: archive,
    };
  }

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("downloads, verifies and keeps the SDK, with NuGet and the CLI's home in the data dir", async () => {
    const dataDir = path.join(tmp, "data-a");
    serve("8.0.404", buildArchive("8.0.404"));
    const lines: string[] = [];
    const provider = new DotnetRuntimeProvider({ dataDir, metadata: mirror });
    const env = await provider.ensure(
      { name: "dotnet", version: "8.0", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    const home = path.join(dataDir, "runtimes", "dotnet", "8.0.404");
    expect(env).toMatchObject({ name: "dotnet", version: "8.0.404", source: "managed" });
    expect(fs.readFileSync(dotnetExecutable(home), "utf8")).toBe("fake dotnet 8.0.404");
    expect(lines).toEqual(
      expect.arrayContaining(["Getting the .NET SDK 8.0.404…", "Installed .NET SDK 8.0.404"]),
    );
    expect(env.pathDirs).toEqual([home]);
    expect(env.env).toMatchObject({
      DOTNET_ROOT: home,
      DOTNET_CLI_HOME: path.join(dataDir, "cache", "dotnet"),
      NUGET_PACKAGES: path.join(dataDir, "cache", "nuget", "packages"),
      DOTNET_CLI_TELEMETRY_OPTOUT: "1",
      MSBUILDDISABLENODEREUSE: "1",
      UseSharedCompilation: "false",
    });
    expect(await env.resolve({ command: "dotnet", args: ["build"] }, silent)).toEqual({
      command: dotnetExecutable(home),
      args: ["build"],
    });
    expect(installedSdks(path.join(dataDir, "runtimes", "dotnet"), "8.0")).toEqual(["8.0.404"]);

    // Offline: the installed SDK still serves its channel, and a pinned version in its band.
    served = {};
    const offline: string[] = [];
    const again = await new DotnetRuntimeProvider({ dataDir, metadata: mirror }).ensure(
      { name: "dotnet", version: "8.0.401", source: "managed" },
      { ...silent, log: (l) => offline.push(l) },
    );
    expect(again.version).toBe("8.0.404");
    expect(offline[0]).toMatch(/^Using the already installed \.NET SDK 8\.0\.404 \(/);
    await expect(
      new DotnetRuntimeProvider({ dataDir, metadata: mirror }).ensure(
        { name: "dotnet", version: "8.0.100", source: "managed" },
        silent,
      ),
    ).rejects.toThrow(/The \.NET SDK 8\.0\.100 isn't available/);
  });

  it("refuses a download that doesn't match its checksum", async () => {
    const dataDir = path.join(tmp, "data-b");
    serve("8.0.404", buildArchive("8.0.404"), "f".repeat(128));
    await expect(
      new DotnetRuntimeProvider({ dataDir, metadata: mirror }).ensure(
        { name: "dotnet", version: "8.0", source: "managed" },
        silent,
      ),
    ).rejects.toThrow(/checksum mismatch/);
    expect(installedSdks(path.join(dataDir, "runtimes", "dotnet"))).toEqual([]);
  });
});
