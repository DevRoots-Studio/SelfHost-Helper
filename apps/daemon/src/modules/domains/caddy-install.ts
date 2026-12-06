import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "../toolchain/runtimes/download.js";

/** The Caddy release that serves apps' domains (ADR-0025). */
export const CADDY_VERSION = "2.11.9";
export const CADDY_RELEASES = "https://github.com/caddyserver/caddy/releases/download";

/** SHA-512 of each release asset, from the release's checksums file, pinned here. */
export const CADDY_DIGESTS: Record<string, string> = {
  linux_amd64:
    "0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75",
  linux_arm64:
    "9e5e76d7888542924de2c25353ae87c5f77e2a22c5b1198633cae13688922282e05383d142599205c88d8d80eee5e967d291214d7abce4835329a191b20dd6e0",
  mac_amd64:
    "c36155058098d916a2f3049be3ade6ccb0a1cb0cf3cb50ee8806ea67d5249e567cf053024a5a4d2d50df5ec338c84c52aae1dfb147dfc62cabe1574a36d39282",
  mac_arm64:
    "166a8fdd183dc597ebe3a12d71e2e8eb313ab673ae8d3e286cb92bb0078d04233c23347543f7d7e8285b44136416e6718b0d106afe973de8ede4d81b6809c6bb",
  windows_amd64:
    "98753d5d42650383d00619ac70917a217141f9e92314185bf6c1b8b439cfcfdf8393da0ebb4675c8cb3b23d29a19aabe99dc5aca64fa1bfc3a1ba22509b06871",
  windows_arm64:
    "db5993910787c83ddb4b42b39c01d987b929f25bbf3b9a497090f2722ec96d140203c17ae8bbaceef2528195c31ebe8a52e043d25448e453b8e98153670eb9c8",
};

export function caddyTarget(platform: string, arch: string): string | undefined {
  const cpu = arch === "x64" ? "amd64" : arch === "arm64" ? "arm64" : undefined;
  const os =
    platform === "linux"
      ? "linux"
      : platform === "darwin"
        ? "mac"
        : platform === "win32"
          ? "windows"
          : undefined;
  return cpu && os ? `${os}_${cpu}` : undefined;
}

export const caddyExecutable = (dir: string, platform: string = process.platform) =>
  path.join(dir, platform === "win32" ? "caddy.exe" : "caddy");

/** Download Caddy, check it against the pinned SHA-512, keep it at `<dir>/<version>/caddy`. */
export async function installCaddy(opts: {
  /** `<dataDir>/tools/caddy` */
  dir: string;
  mirror?: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
  platform?: string;
  arch?: string;
  digests?: Record<string, string>;
  version?: string;
}): Promise<string> {
  const version = opts.version ?? CADDY_VERSION;
  const platform = opts.platform ?? process.platform;
  const target = path.join(opts.dir, version);
  const exe = caddyExecutable(target, platform);
  if (fs.existsSync(path.join(target, INSTALL_MARKER)) && fs.existsSync(exe)) return exe;
  const triple = caddyTarget(platform, opts.arch ?? process.arch);
  const digest = triple && (opts.digests ?? CADDY_DIGESTS)[triple];
  if (!triple || !digest)
    throw new Error(`Caddy has no build for ${platform} ${opts.arch ?? process.arch}`);
  const asset = `caddy_${version}_${triple}.${platform === "win32" ? "zip" : "tar.gz"}`;
  const base = `${(opts.mirror ?? CADDY_RELEASES).replace(/\/+$/, "")}/v${version}`;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const file = path.join(work, asset);
    await downloadVerified({
      url: `${base}/${asset}`,
      digest,
      algorithm: "sha512",
      file,
      what: `Caddy ${version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(file, unpacked, "Caddy", opts.signal);
    const found = path.join(unpacked, path.basename(exe));
    if (!fs.existsSync(found))
      throw new Error(`Unexpected Caddy archive layout (${path.basename(exe)} missing)`);
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    fs.renameSync(found, exe);
    if (platform !== "win32") fs.chmodSync(exe, 0o755);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed Caddy ${version}`);
    return exe;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
