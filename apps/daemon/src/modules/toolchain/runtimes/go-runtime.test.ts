import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { goExecutable, pickGoRelease, type GoRelease } from "./go-install.js";
import { GoRuntimeProvider } from "./go-runtime.js";
import { Runtimes } from "./runtimes.js";

const silent = { signal: new AbortController().signal, log: () => {} };
const GOOS = process.platform === "win32" ? "windows" : process.platform;
const GOARCH = process.arch === "arm64" ? "arm64" : "amd64";
const ext = process.platform === "win32" ? "zip" : "tar.gz";

const release = (version: string, stable = true, sha256 = "0".repeat(64)): GoRelease => ({
  version: `go${version}`,
  stable,
  files: ["linux", "darwin", "windows"].flatMap((os) =>
    ["amd64", "arm64"].map((arch) => ({
      filename: `go${version}.${os}-${arch}.${os === "windows" ? "zip" : "tar.gz"}`,
      os,
      arch,
      version: `go${version}`,
      sha256,
      kind: "archive",
    })),
  ),
});

describe("Go releases", () => {
  const releases = [release("1.27.4"), release("1.26.11"), release("1.28rc1", false)];

  it("picks the newest stable release that meets the minimum", () => {
    expect(pickGoRelease(releases, "1.22", "linux", "x64")).toMatchObject({
      version: "1.27.4",
      file: { filename: "go1.27.4.linux-amd64.tar.gz" },
    });
    expect(pickGoRelease(releases, "1", "win32", "arm64")?.file.filename).toBe(
      "go1.27.4.windows-arm64.zip",
    );
    // Release candidates don't count; nothing released meets 1.28 yet.
    expect(pickGoRelease(releases, "1.28", "darwin", "arm64")).toBeUndefined();
    expect(() => pickGoRelease(releases, "1.22", "aix", "ppc64")).toThrow(/aix ppc64/);
  });
});

/** A local mirror with a fake Go release in the real layout (`go/bin/go`). */
describe("GoRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-go-rt-"));
  let served: Record<string, Buffer | string> = {};
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    const body = served[req.url ?? ""];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";

  function buildArchive(version: string): Buffer {
    const staging = path.join(tmp, `staging-${version}`);
    fs.mkdirSync(path.join(staging, "go", "bin"), { recursive: true });
    fs.writeFileSync(goExecutable(path.join(staging, "go")), `fake go ${version}`);
    const out = path.join(tmp, `go${version}.${ext}`);
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    const format = process.platform === "win32" ? ["-a", "-cf"] : ["-czf"];
    execFileSync(tar, [...format, out, "-C", staging, "go"]);
    return fs.readFileSync(out);
  }

  function serve(version: string, archive: Buffer, sha = crypto.hash("sha256", archive)) {
    served = {
      "/?mode=json": JSON.stringify([release(version, true, sha), release("1.20.1")]),
      [`/go${version}.${GOOS}-${GOARCH}.${ext}`]: archive,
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

  it("downloads, verifies and keeps the newest Go, with caches in the data dir", async () => {
    const dataDir = path.join(tmp, "data-a");
    const app = path.join(tmp, "app");
    fs.mkdirSync(path.join(app, ".selfhost", "bin"), { recursive: true });
    fs.writeFileSync(path.join(app, ".selfhost", "bin", "api"), "built");
    serve("1.27.4", buildArchive("1.27.4"));
    const lines: string[] = [];
    const provider = new GoRuntimeProvider({ dataDir, mirror });
    const env = await provider.ensure(
      { name: "go", version: "1.22", source: "managed" },
      { ...silent, log: (l) => lines.push(l), workdir: app },
    );
    const root = path.join(dataDir, "runtimes", "go", "1.27.4");
    expect(env).toMatchObject({ name: "go", version: "1.27.4", source: "managed" });
    expect(fs.readFileSync(goExecutable(root), "utf8")).toBe("fake go 1.27.4");
    expect(lines).toEqual(expect.arrayContaining(["Getting Go 1.27.4…", "Installed Go 1.27.4"]));
    expect(env.env).toMatchObject({
      GOTOOLCHAIN: "local",
      GOENV: "off",
      GOMODCACHE: path.join(dataDir, "cache", "go", "mod"),
      GOCACHE: path.join(dataDir, "cache", "go", "build"),
      GOFLAGS: "-modcacherw",
    });
    expect(env.pathDirs[0]).toBe(path.join(root, "bin"));

    const go = await env.resolve({ command: "go", args: ["build", "."] }, silent);
    expect(go).toEqual({ command: goExecutable(root), args: ["build", "."] });
    // The app's build runs from its folder (`.exe` added on Windows when that's what exists).
    const bin = await env.resolve({ command: "./.selfhost/bin/api", args: ["-v"] }, silent);
    expect(bin).toEqual({ command: path.join(app, ".selfhost", "bin", "api"), args: ["-v"] });
    expect(await env.resolve({ command: "git", args: [] }, silent)).toEqual({
      command: "git",
      args: [],
    });

    // Installed now: a second app gets it without downloading or saying anything.
    requests.length = 0;
    lines.length = 0;
    const again = new GoRuntimeProvider({ dataDir, mirror });
    await again.ensure(
      { name: "go", version: "1.26", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(requests).toEqual(["/?mode=json"]);
    expect(lines).toEqual([]);
  });

  it("refuses a download whose checksum doesn't match", async () => {
    const dataDir = path.join(tmp, "data-b");
    serve("1.27.4", buildArchive("1.27.4"), "f".repeat(64));
    const provider = new GoRuntimeProvider({
      dataDir,
      mirror,
      systemGo: () => Promise.resolve(undefined),
    });
    await expect(
      provider.ensure({ name: "go", version: "1.22", source: "managed" }, silent),
    ).rejects.toThrow(/Go 1.22 or newer isn't available: .*checksum mismatch/);
    expect(fs.existsSync(path.join(dataDir, "runtimes", "go", "1.27.4"))).toBe(false);
  });

  it("works offline with an installed Go, else the computer's own if it's new enough", async () => {
    const dataDir = path.join(tmp, "data-c");
    serve("1.26.2", buildArchive("1.26.2"));
    await new GoRuntimeProvider({ dataDir, mirror }).ensure(
      { name: "go", version: "1.24", source: "managed" },
      silent,
    );
    const offline = `http://127.0.0.1:9`;
    const lines: string[] = [];
    const log = (l: string) => lines.push(l);
    const system = { executable: "/usr/local/go/bin/go", version: "1.27.0" };
    const provider = new GoRuntimeProvider({
      dataDir,
      mirror: offline,
      systemGo: () => Promise.resolve(system),
    });

    const installed = await provider.ensure(
      { name: "go", version: "1.25", source: "managed" },
      { ...silent, log },
    );
    expect(installed).toMatchObject({ version: "1.26.2", source: "managed" });
    expect(lines[0]).toMatch(/^Using already installed Go 1.26.2/);

    const fromSystem = await provider.ensure(
      { name: "go", version: "1.27", source: "managed" },
      { ...silent, log },
    );
    expect(fromSystem).toMatchObject({ version: "1.27.0", source: "system" });
    expect(await fromSystem.resolve({ command: "go", args: ["version"] }, silent)).toEqual({
      command: system.executable,
      args: ["version"],
    });

    await expect(
      provider.ensure({ name: "go", version: "1.28", source: "managed" }, silent),
    ).rejects.toThrow(/Go 1.28 or newer isn't available/);
  });

  it("is reached through Runtimes by name", async () => {
    const dataDir = path.join(tmp, "data-d");
    serve("1.27.4", buildArchive("1.27.4"));
    const runtimes = new Runtimes({ go: new GoRuntimeProvider({ dataDir, mirror }) });
    const env = await runtimes.ensure({ name: "go", version: "1", source: "managed" }, silent);
    expect(env.name).toBe("go");
  });
});
