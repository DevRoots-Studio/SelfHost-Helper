import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** Where the builds below are published; a mirror keeps the same paths. */
export const RUBY_DIST = "https://github.com";

export interface RubyBuild {
  /** `3.4.6` */
  version: string;
  /** Path under the mirror. */
  path: string;
  sha256: string;
  /** Folder inside the archive that holds `bin/ruby`. */
  root: string;
}

/** `linux-x64` → the build key used below. */
const PLATFORM_KEYS: Record<string, string> = {
  "linux-x64": "x86_64_linux",
  "linux-arm64": "arm64_linux",
  "darwin-x64": "el_capitan",
  "darwin-arm64": "arm64_big_sur",
  "win32-x64": "x64",
};

const homebrew = (version: string, key: string, sha256: string): RubyBuild => ({
  version,
  path: `/Homebrew/homebrew-portable-ruby/releases/download/${version}/portable-ruby-${version}.${key}.bottle.tar.gz`,
  sha256,
  root: `portable-ruby/${version}`,
});

const rubyInstaller = (version: string, sha256: string): RubyBuild => ({
  version,
  path: `/oneclick/rubyinstaller2/releases/download/RubyInstaller-${version}-1/rubyinstaller-${version}-1-x64.7z`,
  sha256,
  root: `rubyinstaller-${version}-1-x64`,
});

/**
 * Pinned Ruby builds per minor version, newest first (ADR-0043). Linux and macOS use Homebrew's
 * portable Ruby (relocatable, statically linked against its own OpenSSL and libyaml; native gems
 * build with the computer's `cc`); Windows uses RubyInstaller's archive. The SHA-256s are
 * GitHub's published digests, or computed from the release when it published none.
 */
export const RUBY_BUILDS: Record<string, Record<string, RubyBuild>> = {
  "3.4": {
    x86_64_linux: homebrew(
      "3.4.6",
      "x86_64_linux",
      "40932a3950ccc8bf9d13d98e692e5518427cc66b4f9520956cec349629d25259",
    ),
    arm64_linux: homebrew(
      "3.4.6",
      "arm64_linux",
      "8e99050efd36456f4740f1c5f048b75290dd646554b0c1b153eb831a9ae1e3e8",
    ),
    el_capitan: homebrew(
      "3.4.6",
      "el_capitan",
      "99bec6d4440dc4f114754f7b9e18d79258a6dacc4089a9a50638e22a1e8665d0",
    ),
    arm64_big_sur: homebrew(
      "3.4.6",
      "arm64_big_sur",
      "62fe925f284cc38aac68b9a42b02cd90de753f8832e8866be3fd60558dd70f67",
    ),
    x64: rubyInstaller(
      "3.4.12",
      "3806f164377824bcb17e1cf39b17d967e2bdc01e8547ce0254cd786dbe2cfe13",
    ),
  },
  "3.3": {
    x86_64_linux: homebrew(
      "3.3.8",
      "x86_64_linux",
      "2449f1f4cbfe2332caa8410cc487fd92fd26a8a74da9f6b8c98f39eb4235fd9a",
    ),
    arm64_linux: homebrew(
      "3.3.8",
      "arm64_linux",
      "e0514b6cc7f3501381b333ee92d5310b8eadb2650086c12304fdbab69c68d16f",
    ),
    el_capitan: homebrew(
      "3.3.8",
      "el_capitan",
      "ef0bc1da0f381f61f3e1fbc1abaf7616f66d1e2fff5eff3682645f966077392d",
    ),
    arm64_big_sur: homebrew(
      "3.3.8",
      "arm64_big_sur",
      "7645e2d653a335798030f6502e7834dfdbeeec5629429a1a34da5dbb2c57d63e",
    ),
    x64: rubyInstaller(
      "3.3.13",
      "590bc6a1a557ae0ae1630ca36be71a253d068b0298c302e9bf803d99a00a6516",
    ),
  },
};

/** `3.3.4` / `ruby-3.3` → `3.3`. */
export const rubyMinor = (version: string) => /^(?:ruby-)?(\d+\.\d+)/.exec(version.trim())?.[1];

/** The build for `version`'s minor on this computer; undefined when none is offered. */
export function pickRubyBuild(
  version: string,
  platform: string,
  arch: string,
  builds: Record<string, Record<string, RubyBuild>> = RUBY_BUILDS,
): RubyBuild | undefined {
  const minor = rubyMinor(version);
  const key = PLATFORM_KEYS[`${platform}-${arch}`];
  if (!key) throw new Error(`Ruby apps aren't supported on ${platform} ${arch} yet`);
  return minor ? builds[minor]?.[key] : undefined;
}

export const rubyExecutable = (home: string, platform: string = process.platform) =>
  path.join(home, "bin", platform === "win32" ? "ruby.exe" : "ruby");

/**
 * Download a pinned Ruby build, verify its SHA-256, and keep it at `<dir>/<version>`
 * (10-toolchain "managed downloads"). Idempotent.
 */
export async function installRuby(opts: {
  /** `<dataDir>/runtimes/ruby` */
  dir: string;
  build: RubyBuild;
  mirror: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const { build } = opts;
  const target = path.join(opts.dir, build.version);
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return target;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const archive = path.join(work, path.posix.basename(build.path));
    await downloadVerified({
      url: `${opts.mirror.replace(/\/+$/, "")}${build.path}`,
      digest: build.sha256,
      file: archive,
      what: `Ruby ${build.version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(archive, unpacked, `Ruby ${build.version}`, opts.signal);
    const root = path.join(unpacked, ...build.root.split("/"));
    if (!fs.existsSync(rubyExecutable(root))) {
      throw new Error(`Unexpected Ruby archive layout (${build.root}/bin missing)`);
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(root, target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed Ruby ${build.version}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
