import crypto from "node:crypto";
import fs from "node:fs";

/**
 * The engine's releases (ADR-0059): each GitHub Release carries one `selfhost` executable per OS
 * and `engine.json`, which lists them with their SHA-256, signed with the release key
 * (`engine.json.sig`, Ed25519 over the file's exact bytes, base64). The engine updates itself
 * from it, and the desktop app installs the engine from it.
 */

export const RELEASES = "https://github.com/DevRoots-Studio/SelfHost-Helper/releases";
export const MANIFEST_NAME = "engine.json";
export const SIGNATURE_NAME = "engine.json.sig";

export interface EngineFile {
  name: string;
  sha256: string;
  size: number;
}

export interface EngineManifest {
  format: 1;
  version: string;
  /** By {@link platformKey}: `windows-x64`, `macos-arm64`, `macos-x64`, `linux-x64`. */
  files: Record<string, EngineFile>;
}

/** This computer's key in {@link EngineManifest.files}. */
export function platformKey(platform: string = process.platform, arch: string = process.arch) {
  const os = platform === "win32" ? "windows" : platform === "darwin" ? "macos" : platform;
  return `${os}-${arch}`;
}

/** The executable's name in a release: `selfhost-1.1.0-windows-x64.exe`. */
export function engineFileName(version: string, key: string): string {
  return `selfhost-${version}-${key}${key.startsWith("windows-") ? ".exe" : ""}`;
}

/** Ed25519 signature of the manifest's exact bytes, base64. */
export function signEngineManifest(bytes: Buffer, privateKeyPem: string): string {
  return crypto.sign(null, bytes, privateKeyPem).toString("base64");
}

/**
 * The manifest, if `signature` is the release key's signature of `bytes` and it's well formed;
 * otherwise an error saying what's wrong.
 */
export function readEngineManifest(
  bytes: Buffer,
  signature: string,
  publicKeyPem: string,
): EngineManifest {
  let signed: boolean;
  try {
    signed = crypto.verify(null, bytes, publicKeyPem, Buffer.from(signature.trim(), "base64"));
  } catch {
    signed = false; // not a key or not a signature
  }
  if (!signed) throw new Error(`${MANIFEST_NAME} isn't signed with the release key`);
  const manifest = JSON.parse(bytes.toString("utf8")) as EngineManifest;
  if (manifest.format !== 1 || typeof manifest.version !== "string" || !manifest.files) {
    throw new Error(`${MANIFEST_NAME} isn't in a format this version understands`);
  }
  return manifest;
}

/** Whether version `a` is newer than `b` (`1.2.0` > `1.1.9`; a pre-release is older). */
export function isNewer(a: string, b: string): boolean {
  const parse = (v: string) => {
    const [core = "", pre] = v.split("-", 2);
    return { nums: core.split(".").map((n) => Number(n) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  if (x.pre === y.pre) return false;
  if (!x.pre) return true; // 1.1.0 > 1.1.0-beta
  if (!y.pre) return false;
  return x.pre > y.pre;
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** The Latest release's manifest, checked against the release key. */
export async function fetchLatestEngine(
  publicKeyPem: string,
  base = `${RELEASES}/latest/download`,
): Promise<EngineManifest> {
  const [bytes, signature] = await Promise.all([
    download(`${base}/${MANIFEST_NAME}`),
    download(`${base}/${SIGNATURE_NAME}`),
  ]);
  return readEngineManifest(bytes, signature.toString("utf8"), publicKeyPem);
}

/**
 * Download this computer's engine from `manifest`'s release into `file` (made executable), after
 * checking its size and SHA-256 against the manifest.
 */
export async function downloadEngine(
  manifest: EngineManifest,
  file: string,
  opts: { key?: string; base?: string } = {},
): Promise<void> {
  const key = opts.key ?? platformKey();
  const entry = manifest.files[key];
  if (!entry) throw new Error(`Release ${manifest.version} has no engine for ${key}`);
  const base = opts.base ?? `${RELEASES}/download/v${manifest.version}`;
  const bytes = await download(`${base}/${entry.name}`);
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== entry.size || sha256 !== entry.sha256) {
    throw new Error(`The download of ${entry.name} doesn't match the release's list`);
  }
  fs.writeFileSync(file, bytes, { mode: 0o755 });
}
