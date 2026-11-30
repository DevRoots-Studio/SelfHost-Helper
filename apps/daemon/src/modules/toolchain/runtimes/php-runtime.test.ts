import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STATIC_PHP_BUILDS, phpExecutable, pickWindowsPhp, type PhpBuild } from "./php-install.js";
import { PhpRuntimeProvider } from "./php-runtime.js";
import { Runtimes } from "./runtimes.js";

const silent = { signal: new AbortController().signal, log: () => {} };

describe("PHP builds", () => {
  it("has a verified static build of every supported minor for Linux and macOS", () => {
    for (const [minor, builds] of Object.entries(STATIC_PHP_BUILDS)) {
      expect(Object.keys(builds).sort()).toEqual([
        "linux-aarch64",
        "linux-x86_64",
        "macos-aarch64",
        "macos-x86_64",
      ]);
      for (const [key, build] of Object.entries(builds)) {
        expect(build.version.startsWith(`${minor}.`)).toBe(true);
        expect(build.file).toBe(`php-${build.version}-cli-${key}.tar.gz`);
        expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
    }
  });

  it("picks the non-thread-safe x64 build from windows.php.net's list", () => {
    const releases = {
      "8.4": {
        version: "8.4.28",
        "ts-vs17-x64": { zip: { path: "php-8.4.28-Win32-vs17-x64.zip", sha256: "a" } },
        "nts-vs17-x86": { zip: { path: "php-8.4.28-nts-Win32-vs17-x86.zip", sha256: "b" } },
        "nts-vs17-x64": { zip: { path: "php-8.4.28-nts-Win32-vs17-x64.zip", sha256: "c" } },
      },
    };
    expect(pickWindowsPhp(releases, "8.4")).toEqual({
      version: "8.4.28",
      file: "php-8.4.28-nts-Win32-vs17-x64.zip",
      sha256: "c",
    });
    expect(pickWindowsPhp(releases, "8.3")).toBeUndefined();
    expect(pickWindowsPhp(null, "8.4")).toBeUndefined();
  });
});

/** Local mirrors with fake PHP builds and a fake Composer, in their real layouts. */
describe("PhpRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-php-rt-"));
  const served: Record<string, Buffer | string> = {};
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    const body = served[req.url ?? ""];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";
  const phar = Buffer.from("<?php // fake composer");
  const composer = { version: "2.11.2", sha256: crypto.hash("sha256", phar) };

  /** A gzipped tar holding `name` (tar reads it whatever the file is called). */
  function archive(name: string, content: string): Buffer {
    const staging = fs.mkdtempSync(path.join(tmp, "staging-"));
    fs.writeFileSync(path.join(staging, name), content);
    const out = path.join(staging, "out.tgz");
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    execFileSync(tar, ["-czf", out, "-C", staging, name]);
    return fs.readFileSync(out);
  }

  function staticBuilds(version: string, sha?: string): Record<string, Record<string, PhpBuild>> {
    const body = archive("php", `fake php ${version}`);
    const file = `php-${version}-cli-linux-x86_64.tar.gz`;
    served[`/static/${file}`] = body;
    served[`/composer/${composer.version}/composer.phar`] = phar;
    const build = { version, file, sha256: sha ?? crypto.hash("sha256", body) };
    return { [version.split(".").slice(0, 2).join(".")]: { "linux-x86_64": build } };
  }

  const provider = (
    dataDir: string,
    extra: Partial<ConstructorParameters<typeof PhpRuntimeProvider>[0]> = {},
  ) =>
    new PhpRuntimeProvider({
      dataDir,
      staticDist: `${mirror}/static`,
      windowsDist: `${mirror}/windows`,
      composerDist: `${mirror}/composer`,
      composer,
      platform: "linux",
      arch: "x64",
      systemPhp: () => Promise.resolve(undefined),
      ...extra,
    });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("downloads and verifies PHP and Composer, with Composer's files in the data dir", async () => {
    const dataDir = path.join(tmp, "data-a");
    const app = path.join(tmp, "app");
    const lines: string[] = [];
    const env = await provider(dataDir, { builds: staticBuilds("8.4.23") }).ensure(
      { name: "php", version: "8.4", source: "managed" },
      { ...silent, log: (l) => lines.push(l), workdir: app },
    );
    const home = path.join(dataDir, "runtimes", "php", "8.4.23");
    const php = phpExecutable(home, "linux");
    const pharPath = path.join(dataDir, "tools", "composer", "2.11.2", "composer.phar");
    expect(env).toMatchObject({ name: "php", version: "8.4.23", source: "managed" });
    expect(fs.readFileSync(php, "utf8")).toBe("fake php 8.4.23");
    expect(fs.readFileSync(pharPath, "utf8")).toBe("<?php // fake composer");
    expect(lines).toEqual([
      "Downloading PHP 8.4.23…",
      "Installed PHP 8.4.23",
      "Downloading Composer 2.11.2…",
    ]);
    expect(env.env).toMatchObject({
      COMPOSER_HOME: path.join(dataDir, "cache", "composer", "home"),
      COMPOSER_CACHE_DIR: path.join(dataDir, "cache", "composer", "files"),
      COMPOSER_NO_INTERACTION: "1",
      PHPRC: "",
      PHP_INI_SCAN_DIR: "",
    });
    expect(env.pathDirs).toEqual([home, path.dirname(pharPath), path.join(app, "vendor", "bin")]);
    // The console's `composer`, through a shell.
    expect(fs.readFileSync(path.join(path.dirname(pharPath), "composer"), "utf8")).toContain(
      'exec php "$(dirname "$0")/composer.phar" "$@"',
    );
    expect(fs.existsSync(path.join(path.dirname(pharPath), "composer.bat"))).toBe(true);
    expect(await env.resolve({ command: "composer", args: ["install"] }, silent)).toEqual({
      command: php,
      args: [pharPath, "install"],
    });
    expect(await env.resolve({ command: "php", args: ["artisan", "serve"] }, silent)).toEqual({
      command: php,
      args: ["artisan", "serve"],
    });

    // Installed now: nothing downloaded, nothing said.
    requests.length = 0;
    lines.length = 0;
    await provider(dataDir, {
      builds: staticBuilds("8.4.23"),
      staticDist: "http://127.0.0.1:9",
    }).ensure(
      { name: "php", version: "8.4.1", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(requests).toEqual([]);
    expect(lines).toEqual([]);
  });

  it("installs the Windows build from releases.json with its extensions turned on", async () => {
    const dataDir = path.join(tmp, "data-b");
    const zip = archive("php.exe", "fake php.exe");
    served["/windows/releases.json"] = JSON.stringify({
      "8.3": {
        version: "8.3.37",
        "nts-vs16-x64": {
          zip: { path: "php-8.3.37-nts-Win32-vs16-x64.zip", sha256: crypto.hash("sha256", zip) },
        },
      },
    });
    served["/windows/php-8.3.37-nts-Win32-vs16-x64.zip"] = zip;
    served[`/composer/${composer.version}/composer.phar`] = phar;
    const env = await provider(dataDir, { platform: "win32" }).ensure(
      { name: "php", version: "8.3", source: "managed" },
      silent,
    );
    const home = path.join(dataDir, "runtimes", "php", "8.3.37");
    expect(env).toMatchObject({ version: "8.3.37", source: "managed" });
    const ini = fs.readFileSync(path.join(home, "php.ini"), "utf8");
    expect(ini).toContain('extension_dir = "ext"');
    expect(ini.split("\r\n")).toEqual(
      expect.arrayContaining([
        "extension=openssl",
        "extension=curl",
        "extension=zip",
        "extension=pdo_sqlite",
      ]),
    );

    // releases.json unreachable (offline): the installed build of that minor still does.
    const lines: string[] = [];
    const offline = await provider(dataDir, {
      platform: "win32",
      windowsDist: "http://127.0.0.1:9",
    }).ensure(
      { name: "php", version: "8.3", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(offline).toMatchObject({ version: "8.3.37", source: "managed" });
    expect(lines[0]).toMatch(/^Using the already installed PHP 8\.3\.37 \(/);
  });

  it("refuses a corrupted download, then uses the computer's PHP only if it's the same minor", async () => {
    const dataDir = path.join(tmp, "data-c");
    const corrupted = staticBuilds("8.5.8", "f".repeat(64));
    const system = { executable: "/usr/bin/php", version: "8.5.1" };
    const env = await provider(dataDir, {
      builds: corrupted,
      systemPhp: () => Promise.resolve(system),
    }).ensure({ name: "php", version: "8.5", source: "managed" }, silent);
    expect(env).toMatchObject({ version: "8.5.1", source: "system" });
    expect(await env.resolve({ command: "php", args: ["-v"] }, silent)).toEqual({
      command: system.executable,
      args: ["-v"],
    });
    await expect(
      provider(dataDir, {
        builds: corrupted,
        systemPhp: () => Promise.resolve({ executable: "/usr/bin/php", version: "8.2.4" }),
      }).ensure({ name: "php", version: "8.5", source: "managed" }, silent),
    ).rejects.toThrow(/PHP 8\.5 isn't available: .*checksum mismatch.*Run the app in Docker/);
  });

  it("uses the default PHP when any will do, and is reached through Runtimes", async () => {
    const dataDir = path.join(tmp, "data-d");
    const runtimes = new Runtimes({ php: provider(dataDir, { builds: staticBuilds("8.4.23") }) });
    const env = await runtimes.ensure(
      { name: "php", version: "7.4", source: "managed", flexible: true },
      silent,
    );
    expect(env).toMatchObject({ name: "php", version: "8.4.23" });
  });
});
