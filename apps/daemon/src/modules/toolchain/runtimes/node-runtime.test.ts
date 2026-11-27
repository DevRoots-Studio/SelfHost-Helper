import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installedNodeVersions, nodeLayout } from "./node-install.js";
import { checksumFor, nodeArchive, pickNodeRelease } from "./node-releases.js";
import { NodeRuntimeProvider } from "./node-runtime.js";

describe("node releases", () => {
  const releases = [
    { version: "v26.1.0", files: ["linux-x64", "win-x64-zip"] },
    { version: "v24.12.0", files: ["linux-x64"] },
    { version: "v24.11.1", files: ["linux-x64", "win-x64-zip"] },
  ];

  it("picks the newest release with a build for this platform", () => {
    expect(pickNodeRelease(releases, "24", "linux-x64")).toBe("24.12.0");
    expect(pickNodeRelease(releases, "24", "win-x64-zip")).toBe("24.11.1");
    expect(pickNodeRelease(releases, "24.11", "linux-x64")).toBe("24.11.1");
    expect(pickNodeRelease(releases, "24.11.1", "linux-x64")).toBe("24.11.1");
    expect(pickNodeRelease(releases, "2", "linux-x64")).toBeUndefined();
    expect(pickNodeRelease(releases, "22", "linux-x64")).toBeUndefined();
  });

  it("names archives per OS and reads checksums", () => {
    expect(nodeArchive("24.1.0", "win32", "x64").file).toBe("node-v24.1.0-win-x64.zip");
    expect(nodeArchive("24.1.0", "darwin", "arm64").filesKey).toBe("osx-arm64-tar");
    expect(() => nodeArchive("24.1.0", "aix", "x64")).toThrow(/aix/);
    const hash = "a".repeat(64);
    expect(
      checksumFor(`${hash}  node-v24.1.0-win-x64.zip\nzzz  other\n`, "node-v24.1.0-win-x64.zip"),
    ).toBe(hash);
  });
});

// A local mirror serving a fake Node build in the real layout.
describe("NodeRuntimeProvider", () => {
  const VERSION = "99.1.0";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-node-rt-"));
  const archive = nodeArchive(VERSION, process.platform, process.arch);
  let served: Record<string, Buffer | string> = {};
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    const url = req.url ?? "";
    requests.push(url);
    const body = served[url];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";

  function buildArchive(): Buffer {
    const staging = path.join(tmp, "staging");
    const root = path.join(staging, archive.folder);
    const layout = nodeLayout(root);
    fs.mkdirSync(path.dirname(layout.npmCli), { recursive: true });
    fs.mkdirSync(path.dirname(layout.node), { recursive: true });
    fs.writeFileSync(layout.node, "fake node");
    fs.writeFileSync(layout.npmCli, "fake npm");
    const out = path.join(tmp, archive.file);
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    const format = process.platform === "win32" ? ["-a", "-cf"] : ["-czf"];
    execFileSync(tar, [...format, out, "-C", staging, archive.folder]);
    return fs.readFileSync(out);
  }

  const silent = { signal: new AbortController().signal, log: () => {} };
  const provider = (
    dataDir: string,
    extra: Partial<ConstructorParameters<typeof NodeRuntimeProvider>[0]> = {},
  ) => new NodeRuntimeProvider({ dataDir, mirror, ...extra });

  beforeAll(async () => {
    const zip = buildArchive();
    const sha = crypto.createHash("sha256").update(zip).digest("hex");
    served = {
      "/index.json": JSON.stringify([
        { version: `v${VERSION}`, files: [archive.filesKey] },
        { version: "v98.0.0", files: [archive.filesKey] },
      ]),
      [`/v${VERSION}/SHASUMS256.txt`]: `${sha}  ${archive.file}\n`,
      [`/v${VERSION}/${archive.file}`]: zip,
    };
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("downloads, verifies and installs a Node version once, then resolves npm to it", async () => {
    const dataDir = path.join(tmp, "data-ok");
    const lines: string[] = [];
    const p = provider(dataDir);
    const opts = { ...silent, log: (l: string) => lines.push(l) };
    const [env, again] = await Promise.all([
      p.ensure({ name: "node", version: "99", source: "managed" }, opts),
      p.ensure({ name: "node", version: "99", source: "managed" }, opts),
    ]);
    expect(env.version).toBe(VERSION);
    expect(again.version).toBe(VERSION);
    expect(requests.filter((r) => r.endsWith(archive.file))).toHaveLength(1);
    expect(lines).toContain(`Installed Node ${VERSION}`);

    const layout = nodeLayout(path.join(dataDir, "runtimes", "node", VERSION));
    expect(fs.readFileSync(layout.node, "utf8")).toBe("fake node");
    expect(env.pathDirs).toEqual([layout.binDir]);
    expect(await env.resolve({ command: "npm", args: ["ci"] }, silent)).toEqual({
      command: layout.node,
      args: [layout.npmCli, "ci"],
    });
    expect(await env.resolve({ command: "next", args: ["start"] }, silent)).toEqual({
      command: "next",
      args: ["start"],
    });
    await expect(env.resolve({ command: "bun", args: [] }, silent)).rejects.toThrow(/Bun/);
  });

  it("refuses a download whose checksum doesn't match", async () => {
    const dataDir = path.join(tmp, "data-bad");
    const original = served[`/v${VERSION}/SHASUMS256.txt`];
    served[`/v${VERSION}/SHASUMS256.txt`] = `${"0".repeat(64)}  ${archive.file}\n`;
    try {
      await expect(
        provider(dataDir).ensure({ name: "node", version: VERSION, source: "managed" }, silent),
      ).rejects.toThrow(/checksum mismatch/);
      expect(installedNodeVersions(path.join(dataDir, "runtimes", "node"))).toEqual([]);
      expect(fs.readdirSync(path.join(dataDir, "runtimes", "node"))).toEqual([]);
    } finally {
      served[`/v${VERSION}/SHASUMS256.txt`] = original ?? "";
    }
  });

  it("works offline with an installed version, or the daemon's own Node", async () => {
    const dataDir = path.join(tmp, "data-ok"); // installed by the first test
    const offline = provider(dataDir, { fetch: () => Promise.reject(new Error("offline")) });
    expect(
      (await offline.ensure({ name: "node", version: "99", source: "managed" }, silent)).version,
    ).toBe(VERSION);

    const fresh = provider(path.join(tmp, "data-empty"), {
      fetch: () => Promise.reject(new Error("offline")),
      systemNode: { executable: process.execPath, version: "42.0.1" },
    });
    const system = await fresh.ensure({ name: "node", version: "42", source: "managed" }, silent);
    expect(system).toMatchObject({ version: "42.0.1", source: "system" });
    expect(await system.resolve({ command: "node", args: ["a.js"] }, silent)).toEqual({
      command: process.execPath,
      args: ["a.js"],
    });
    await expect(
      fresh.ensure({ name: "node", version: "41", source: "managed" }, silent),
    ).rejects.toThrow(/Node 41 isn't available/);

    // No version asked for: any supported LTS on hand will do, but not an odd/old one.
    const lts = provider(path.join(tmp, "data-empty"), {
      fetch: () => Promise.reject(new Error("offline")),
      systemNode: { executable: process.execPath, version: "24.3.0" },
    });
    const flexible = { name: "node", version: "26", source: "managed", flexible: true } as const;
    expect(await lts.ensure(flexible, silent)).toMatchObject({
      version: "24.3.0",
      source: "system",
    });
    await expect(lts.ensure({ ...flexible, flexible: false }, silent)).rejects.toThrow(
      /Node 26 isn't available/,
    );
    const odd = provider(path.join(tmp, "data-empty"), {
      fetch: () => Promise.reject(new Error("offline")),
      systemNode: { executable: process.execPath, version: "25.1.0" },
    });
    await expect(odd.ensure(flexible, silent)).rejects.toThrow(/Node 26 isn't available/);
  });

  it("rejects runtimes it doesn't manage", async () => {
    await expect(
      provider(path.join(tmp, "x")).ensure(
        { name: "python", version: "3", source: "managed" },
        silent,
      ),
    ).rejects.toThrow(/python runtime isn't supported/);
  });
});
