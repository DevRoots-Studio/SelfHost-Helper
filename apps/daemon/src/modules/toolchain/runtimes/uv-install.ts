import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** The uv release SelfHost Helper manages Python with (ADR-0037). */
export const UV_VERSION = "0.12.24";
export const UV_RELEASES = "https://github.com/astral-sh/uv/releases/download";

/** Release asset for this computer, e.g. `uv-x86_64-unknown-linux-gnu.tar.gz`. */
export function uvAsset(platform: string, arch: string): string {
  const cpu = arch === "x64" ? "x86_64" : arch === "arm64" ? "aarch64" : undefined;
  const os =
    platform === "linux"
      ? "unknown-linux-gnu"
      : platform === "darwin"
        ? "apple-darwin"
        : platform === "win32"
          ? "pc-windows-msvc"
          : undefined;
  if (!cpu || !os) throw new Error(`Python apps aren't supported on ${platform} ${arch} yet`);
  return `uv-${cpu}-${os}.${platform === "win32" ? "zip" : "tar.gz"}`;
}

export const uvExecutable = (dir: string, platform: string = process.platform) =>
  path.join(dir, platform === "win32" ? "uv.exe" : "uv");

/** Find a file by name anywhere under `dir` (archives nest it in a folder, or not). */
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
 * Download uv from its official GitHub release, verify it against the published `.sha256`, and
 * keep it at `<dir>/<version>/uv` (10-toolchain "managed downloads"). Idempotent.
 */
export async function installUv(opts: {
  /** `<dataDir>/tools/uv` */
  dir: string;
  version?: string;
  mirror?: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
  platform?: string;
  arch?: string;
}): Promise<string> {
  const version = opts.version ?? UV_VERSION;
  const platform = opts.platform ?? process.platform;
  const target = path.join(opts.dir, version);
  const exe = uvExecutable(target, platform);
  if (fs.existsSync(path.join(target, INSTALL_MARKER)) && fs.existsSync(exe)) return exe;

  const asset = uvAsset(platform, opts.arch ?? process.arch);
  const base = `${(opts.mirror ?? UV_RELEASES).replace(/\/+$/, "")}/${version}`;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const sums = await opts.fetch(`${base}/${asset}.sha256`, { signal: opts.signal });
    if (!sums.ok) throw new Error(`Couldn't get uv ${version} checksums (HTTP ${sums.status})`);
    const expected = /^([a-f0-9]{64})\b/i.exec((await sums.text()).trim())?.[1];
    if (!expected) throw new Error(`No checksum published for ${asset}`);

    const file = path.join(work, asset);
    await downloadVerified({
      url: `${base}/${asset}`,
      sha256: expected,
      file,
      what: `uv ${version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(file, unpacked, "uv", opts.signal);
    const found = findFile(unpacked, path.basename(exe));
    if (!found) throw new Error(`Unexpected uv archive layout (${path.basename(exe)} missing)`);

    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    fs.renameSync(found, exe);
    if (platform !== "win32") fs.chmodSync(exe, 0o755);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed uv ${version}`);
    return exe;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
