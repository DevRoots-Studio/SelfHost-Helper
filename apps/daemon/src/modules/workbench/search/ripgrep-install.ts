import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "../../toolchain/runtimes/download.js";

/** The ripgrep release the engine searches app folders with (16-v0-feature-parity "Search"). */
export const RIPGREP_VERSION = "15.2.0";
export const RIPGREP_RELEASES = "https://github.com/BurntSushi/ripgrep/releases/download";

/**
 * SHA-256 of each release asset, copied from the release's `.sha256` files and kept here so a
 * tampered release (or mirror) can't swap the binary: the download is checked against these.
 */
export const RIPGREP_DIGESTS: Record<string, string> = {
  "aarch64-apple-darwin": "3750b2e93f37e0c692657da574d7019a101c0084da05a790c83fd335bad973e4",
  "x86_64-apple-darwin": "af7825fcc69a2afc7a7aea55fc9af90e26421d8f20fe59df32e233c0b8a231c1",
  "aarch64-unknown-linux-musl": "800b1e7206afe799dfb5a6901f23147cfaabe0e52210538100f61e86e1740915",
  "x86_64-unknown-linux-musl": "33e15bcf1624b25cdd2a55813a47a2f95dbe126268203e76aa6a585d1e7b149c",
  "aarch64-pc-windows-msvc": "e4abca10c3a64ebea742667dd7009449d49403db5460dd6873e389fa2945360f",
  "x86_64-pc-windows-msvc": "71b2fef860abe467217a538ff31de02f5258807c0129f771846f87bd029aafc5",
};

/** The release's target triple for this computer, or undefined when there's no build for it. */
export function ripgrepTarget(platform: string, arch: string): string | undefined {
  const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "aarch64" : undefined;
  // musl builds on Linux: static, so they run on any distribution.
  const os =
    platform === "linux"
      ? "unknown-linux-musl"
      : platform === "darwin"
        ? "apple-darwin"
        : platform === "win32"
          ? "pc-windows-msvc"
          : undefined;
  return cpu && os ? `${cpu}-${os}` : undefined;
}

export const ripgrepExecutable = (dir: string, platform: string = process.platform) =>
  path.join(dir, platform === "win32" ? "rg.exe" : "rg");

function findFile(dir: string, name: string): string | undefined {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name === name) return full;
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Download ripgrep from its official release, check it against the pinned digest, and keep it at
 * `<dir>/<version>/rg` (10-toolchain "managed downloads"). Idempotent.
 */
export async function installRipgrep(opts: {
  /** `<dataDir>/tools/ripgrep` */
  dir: string;
  mirror?: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
  platform?: string;
  arch?: string;
  /** Tests: digests for their own archives. */
  digests?: Record<string, string>;
  version?: string;
}): Promise<string> {
  const version = opts.version ?? RIPGREP_VERSION;
  const platform = opts.platform ?? process.platform;
  const target = path.join(opts.dir, version);
  const exe = ripgrepExecutable(target, platform);
  if (fs.existsSync(path.join(target, INSTALL_MARKER)) && fs.existsSync(exe)) return exe;

  const triple = ripgrepTarget(platform, opts.arch ?? process.arch);
  const digest = triple && (opts.digests ?? RIPGREP_DIGESTS)[triple];
  if (!triple || !digest)
    throw new Error(`ripgrep has no build for ${platform} ${opts.arch ?? process.arch}`);
  const asset = `ripgrep-${version}-${triple}.${platform === "win32" ? "zip" : "tar.gz"}`;
  const base = `${(opts.mirror ?? RIPGREP_RELEASES).replace(/\/+$/, "")}/${version}`;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const file = path.join(work, asset);
    await downloadVerified({
      url: `${base}/${asset}`,
      digest,
      file,
      what: `ripgrep ${version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(file, unpacked, "ripgrep", opts.signal);
    const found = findFile(unpacked, path.basename(exe));
    if (!found)
      throw new Error(`Unexpected ripgrep archive layout (${path.basename(exe)} missing)`);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    fs.renameSync(found, exe);
    if (platform !== "win32") fs.chmodSync(exe, 0o755);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed ripgrep ${version}`);
    return exe;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
