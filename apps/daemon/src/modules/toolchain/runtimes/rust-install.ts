import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified } from "./download.js";

/** rustup's own distribution; `archive/<version>/<target>/rustup-init` is kept for every release. */
export const RUSTUP_DIST = "https://static.rust-lang.org/rustup";

/** rustup-init, pinned like uv (ADR-0045), with the SHA-256s the archive publishes beside it. */
export const RUSTUP = {
  version: "1.29.3",
  sha256: {
    "x86_64-unknown-linux-gnu": "b1c8cb14e30889e7e2999e6b69e62d9e9b9ffc0f4df8180564d306d9680e6c55",
    "aarch64-unknown-linux-gnu": "9f608c142e0e38a78957d0661ba1dfaf0b6fb37184cfaa4b9a0aa57af6184282",
    "x86_64-apple-darwin": "bc107f1fb0228de7fa32413c89c1b305cea9cd256e94b01150cd054128145429",
    "aarch64-apple-darwin": "63752a1919a3a4793173ec70f8f212621a7ce38ba6a246095984482f4de20f9f",
    "x86_64-pc-windows-msvc": "38027d51d69a5d05493627a0634dbea52d6cd793c8f072d2373d3f4163eec7db",
    "aarch64-pc-windows-msvc": "407e0d72f81d26a01f9d032b8317908cbb2917ba22765474b682b41390792ad9",
  } as Record<string, string>,
};

const TARGETS: Record<string, string> = {
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
};

/** The host triple rustup is built for here. */
export function rustTarget(platform: string, arch: string): string {
  const target = TARGETS[`${platform}-${arch}`];
  if (!target) throw new Error(`Rust apps aren't supported on ${platform} ${arch} yet`);
  return target;
}

const exe = (name: string, platform: string) => (platform === "win32" ? `${name}.exe` : name);

/** `<cargoHome>/bin/<tool>`: rustup's proxies (cargo, rustc) and rustup itself. */
export const cargoBin = (cargoHome: string, tool: string, platform: string = process.platform) =>
  path.join(cargoHome, "bin", exe(tool, platform));

/**
 * A channel rustup accepts: `stable`, `beta`, `nightly`, `1.82`, `1.82.0`, optionally dated
 * (`nightly-2026-01-15`). Anything else (paths, custom names) isn't installed for the app.
 */
export const isChannel = (channel: string) =>
  /^(?:stable|beta|nightly|\d+\.\d+(?:\.\d+)?)(?:-\d{4}-\d{2}-\d{2})?$/.test(channel);

/** Download rustup-init for this computer and verify it. Idempotent; returns its path. */
export async function downloadRustupInit(opts: {
  /** `<dataDir>/tools/rustup` */
  dir: string;
  version: string;
  target: string;
  sha256: string;
  dist: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const windows = opts.target.includes("windows");
  const target = path.join(opts.dir, opts.version);
  const file = path.join(target, windows ? "rustup-init.exe" : "rustup-init");
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return file;
  fs.mkdirSync(target, { recursive: true });
  await downloadVerified({
    url: `${opts.dist.replace(/\/+$/, "")}/archive/${opts.version}/${opts.target}/${path.basename(file)}`,
    digest: opts.sha256,
    file,
    what: `rustup ${opts.version}`,
    fetch: opts.fetch,
    signal: opts.signal,
    log: opts.log,
  });
  if (!windows) fs.chmodSync(file, 0o755);
  fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
  return file;
}
