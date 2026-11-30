import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUBY_BUILDS, pickRubyBuild, rubyExecutable, type RubyBuild } from "./ruby-install.js";
import { RubyRuntimeProvider } from "./ruby-runtime.js";
import { Runtimes } from "./runtimes.js";

const silent = { signal: new AbortController().signal, log: () => {} };
const KEYS: Record<string, string> = {
  "linux-x64": "x86_64_linux",
  "linux-arm64": "arm64_linux",
  "darwin-x64": "el_capitan",
  "darwin-arm64": "arm64_big_sur",
  "win32-x64": "x64",
};
const KEY = KEYS[`${process.platform}-${process.arch}`] ?? "x86_64_linux";
const ext = process.platform === "win32" ? "zip" : "tar.gz";

describe("Ruby builds", () => {
  it("has a verified build of every supported minor for every platform", () => {
    for (const [minor, builds] of Object.entries(RUBY_BUILDS)) {
      expect(Object.keys(builds).sort()).toEqual(Object.values(KEYS).sort());
      for (const build of Object.values(builds)) {
        expect(build.version.startsWith(`${minor}.`)).toBe(true);
        expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(build.path).toContain(build.version);
      }
    }
  });

  it("picks the build of the minor asked for", () => {
    expect(pickRubyBuild("3.3.4", "linux", "x64")?.version).toBe("3.3.8");
    expect(pickRubyBuild("ruby-3.4", "darwin", "arm64")?.path).toMatch(/arm64_big_sur/);
    expect(pickRubyBuild("3.4", "win32", "x64")?.path).toMatch(
      /rubyinstaller-3\.4\.\d+-1-x64\.7z$/,
    );
    expect(pickRubyBuild("3.1", "linux", "x64")).toBeUndefined();
    expect(() => pickRubyBuild("3.4", "aix", "ppc64")).toThrow(/aix ppc64/);
  });
});

/** A local mirror with fake Ruby builds in their real layout (`<root>/bin/ruby`). */
describe("RubyRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-ruby-rt-"));
  const served: Record<string, Buffer> = {};
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    const body = served[req.url ?? ""];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";

  /** Builds for 3.4 and 3.3 on this platform, served from the mirror; `sha` overrides the digest. */
  function builds(version: string, sha?: string): Record<string, Record<string, RubyBuild>> {
    const root = `portable-ruby/${version}`;
    const staging = path.join(tmp, `staging-${version}`);
    fs.mkdirSync(path.join(staging, root, "bin"), { recursive: true });
    fs.writeFileSync(rubyExecutable(path.join(staging, root)), `fake ruby ${version}`);
    const out = path.join(tmp, `ruby-${version}.${ext}`);
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    const format = process.platform === "win32" ? ["-a", "-cf"] : ["-czf"];
    execFileSync(tar, [...format, out, "-C", staging, "portable-ruby"]);
    const archive = fs.readFileSync(out);
    const file = `/rubies/${version}/ruby-${version}.${ext}`;
    served[file] = archive;
    const build: RubyBuild = {
      version,
      path: file,
      sha256: sha ?? crypto.hash("sha256", archive),
      root,
    };
    return { [version.split(".").slice(0, 2).join(".")]: { [KEY]: build } };
  }

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("downloads, verifies and keeps Ruby, with gems and Bundler's settings kept apart", async () => {
    const dataDir = path.join(tmp, "data-a");
    const app = path.join(tmp, "app");
    const lines: string[] = [];
    const provider = new RubyRuntimeProvider({
      dataDir,
      mirror,
      builds: builds("3.4.6"),
      systemRuby: () => Promise.resolve(undefined),
    });
    const env = await provider.ensure(
      { name: "ruby", version: "3.4", source: "managed" },
      { ...silent, log: (l) => lines.push(l), workdir: app },
    );
    const home = path.join(dataDir, "runtimes", "ruby", "3.4.6");
    const ruby = rubyExecutable(home);
    expect(env).toMatchObject({ name: "ruby", version: "3.4.6", source: "managed" });
    expect(fs.readFileSync(ruby, "utf8")).toBe("fake ruby 3.4.6");
    expect(lines).toEqual(["Downloading Ruby 3.4.6…", "Installed Ruby 3.4.6"]);
    const gems = path.join(dataDir, "cache", "ruby", "gems", "3.4");
    expect(env.env).toMatchObject({
      GEM_HOME: gems,
      GEM_PATH: gems,
      GEM_SPEC_CACHE: path.join(dataDir, "cache", "ruby", "specs"),
      BUNDLE_USER_HOME: path.join(dataDir, "cache", "ruby", "bundle"),
      BUNDLE_PATH: path.join(app, "vendor", "bundle"),
      RUBYOPT: "",
    });
    expect(env.pathDirs).toEqual([path.join(home, "bin")]);

    // bundle and gem are Ruby scripts, run with this Ruby on every platform.
    expect(await env.resolve({ command: "bundle", args: ["install"] }, silent)).toEqual({
      command: ruby,
      args: [path.join(home, "bin", "bundle"), "install"],
    });
    expect(await env.resolve({ command: "ruby", args: ["app.rb"] }, silent)).toEqual({
      command: ruby,
      args: ["app.rb"],
    });
    expect(await env.resolve({ command: "rails", args: ["s"] }, silent)).toEqual({
      command: "rails",
      args: ["s"],
    });

    // Installed now: no download, and nothing to say, even offline.
    requests.length = 0;
    lines.length = 0;
    const offline = new RubyRuntimeProvider({
      dataDir,
      mirror: "http://127.0.0.1:9",
      builds: builds("3.4.6"),
    });
    await offline.ensure(
      { name: "ruby", version: "3.4.1", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(requests).toEqual([]);
    expect(lines).toEqual(["Using Ruby 3.4.6 for 3.4.1 (the closest one available)"]);
  });

  it("refuses a corrupted download, then uses the computer's Ruby only if it's the same minor", async () => {
    const dataDir = path.join(tmp, "data-b");
    const corrupted = builds("3.3.8", "f".repeat(64));
    const system = { executable: "/usr/bin/ruby", version: "3.3.5" };
    const lines: string[] = [];
    const provider = new RubyRuntimeProvider({
      dataDir,
      mirror,
      builds: corrupted,
      systemRuby: () => Promise.resolve(system),
    });
    const env = await provider.ensure(
      { name: "ruby", version: "3.3", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(env).toMatchObject({ version: "3.3.5", source: "system" });
    expect(lines.at(-1)).toMatch(
      /^Using the Ruby 3\.3\.5 already on this computer \(.*checksum mismatch/,
    );
    expect(fs.existsSync(path.join(dataDir, "runtimes", "ruby", "3.3.8"))).toBe(false);
    expect(await env.resolve({ command: "ruby", args: ["-v"] }, silent)).toEqual({
      command: system.executable,
      args: ["-v"],
    });

    const otherMinor = new RubyRuntimeProvider({
      dataDir,
      mirror,
      builds: corrupted,
      systemRuby: () => Promise.resolve({ executable: "/usr/bin/ruby", version: "3.2.2" }),
    });
    await expect(
      otherMinor.ensure({ name: "ruby", version: "3.3", source: "managed" }, silent),
    ).rejects.toThrow(/Ruby 3\.3 isn't available: .*checksum mismatch.*Run the app in Docker/);
  });

  it("runs a Ruby with no managed build on the computer's own, or the default when any will do", async () => {
    const dataDir = path.join(tmp, "data-c");
    const provider = new RubyRuntimeProvider({
      dataDir,
      mirror,
      builds: builds("3.4.6"),
      systemRuby: () => Promise.resolve({ executable: "/opt/ruby/bin/ruby", version: "3.1.4" }),
    });
    expect(
      await provider.ensure({ name: "ruby", version: "3.1.4", source: "managed" }, silent),
    ).toMatchObject({ version: "3.1.4", source: "system" });
    await expect(
      provider.ensure({ name: "ruby", version: "3.2", source: "managed" }, silent),
    ).rejects.toThrow(/Ruby 3\.2 isn't available: no managed build of Ruby 3\.2/);
    expect(
      await provider.ensure(
        { name: "ruby", version: "3.0", source: "managed", flexible: true },
        silent,
      ),
    ).toMatchObject({ version: "3.4.6", source: "managed" });
  });

  it("is reached through Runtimes by name", async () => {
    const dataDir = path.join(tmp, "data-d");
    const runtimes = new Runtimes({
      ruby: new RubyRuntimeProvider({ dataDir, mirror, builds: builds("3.4.6") }),
    });
    const env = await runtimes.ensure({ name: "ruby", version: "3.4", source: "managed" }, silent);
    expect(env.name).toBe("ruby");
  });
});
