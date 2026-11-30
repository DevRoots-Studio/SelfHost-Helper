import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** Microsoft's release metadata: every SDK with its files and SHA-512 (ADR-0041). */
export const DOTNET_METADATA = "https://builds.dotnet.microsoft.com/dotnet/release-metadata";

export interface DotnetSdk {
  version: string;
  url: string;
  name: string;
  /** SHA-512, hex. */
  hash: string;
}

interface ReleasesJson {
  releases?: {
    sdks?: {
      version?: string;
      files?: { rid?: string; name?: string; url?: string; hash?: string }[];
    }[];
  }[];
}

const OS: Record<string, string> = { linux: "linux", darwin: "osx", win32: "win" };
const ARCH: Record<string, string> = { x64: "x64", arm64: "arm64" };

/** The runtime identifier of this computer (`linux-x64`, `osx-arm64`, `win-x64`). */
export function dotnetRid(platform: string, arch: string): string {
  const os = OS[platform];
  const cpu = ARCH[arch];
  if (!os || !cpu) throw new Error(`.NET apps aren't supported on ${platform} ${arch} yet`);
  return `${os}-${cpu}`;
}

/** `8.0.404` and `8.0` both belong to channel `8.0`. */
export const channelOf = (version: string) => /^(\d+\.\d+)/.exec(version)?.[1];

export const releasesUrl = (metadata: string, channel: string) =>
  `${metadata.replace(/\/+$/, "")}/${channel}/releases.json`;

const parts = (v: string) => v.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
export function compareVersions(a: string, b: string): number {
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  // A preview comes before its release.
  return Number(b.includes("-")) - Number(a.includes("-"));
}

/** `8.0.404` → `8.0.4`: SDKs of one feature band (global.json's default roll-forward stays in it). */
const band = (v: string) => {
  const [major, minor, patch] = v.split(/[.-]/);
  return `${major}.${minor}.${Math.floor(Number(patch) / 100)}`;
};

/**
 * Which SDK versions satisfy what the plan asks for: a channel (`8.0`, the newest release in it)
 * or an exact version from global.json (that one, else a newer patch of its feature band).
 */
export function sdkMatches(version: string, wanted: string): boolean {
  if (/^\d+\.\d+$/.test(wanted)) return channelOf(version) === wanted && !version.includes("-");
  return (
    version === wanted ||
    (band(version) === band(wanted) &&
      compareVersions(version, wanted) >= 0 &&
      !version.includes("-"))
  );
}

/** The best SDK in a channel's releases.json for this computer: the exact one, else the newest match. */
export function pickSdk(json: unknown, wanted: string, rid: string): DotnetSdk | undefined {
  const archive = rid.startsWith("win-") ? ".zip" : ".tar.gz";
  const found: DotnetSdk[] = [];
  for (const release of (json as ReleasesJson).releases ?? []) {
    for (const sdk of release.sdks ?? []) {
      const file = sdk.files?.find((f) => f.rid === rid && f.name?.endsWith(archive));
      if (!sdk.version || !file?.url || !file.hash || !file.name) continue;
      if (!sdkMatches(sdk.version, wanted)) continue;
      found.push({ version: sdk.version, url: file.url, name: file.name, hash: file.hash });
    }
  }
  return (
    found.find((s) => s.version === wanted) ??
    found.sort((a, b) => compareVersions(b.version, a.version))[0]
  );
}

export const dotnetExecutable = (home: string, platform: string = process.platform) =>
  path.join(home, platform === "win32" ? "dotnet.exe" : "dotnet");

/** Complete SDK installs under `<dir>` that satisfy `wanted` (any, without it), newest first. */
export function installedSdks(dir: string, wanted?: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter(
      (n) =>
        /^\d+\.\d+\.\d+/.test(n) &&
        (!wanted || sdkMatches(n, wanted)) &&
        fs.existsSync(path.join(dir, n, INSTALL_MARKER)),
    )
    .sort((a, b) => compareVersions(b, a));
}

/** Download an SDK, verify it, and keep it at `<dir>/<version>`. Idempotent. */
export async function installSdk(opts: {
  /** `<dataDir>/runtimes/dotnet` */
  dir: string;
  sdk: DotnetSdk;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const { sdk } = opts;
  const target = path.join(opts.dir, sdk.version);
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return target;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  const what = `.NET SDK ${sdk.version}`;
  try {
    const archive = path.join(work, sdk.name);
    await downloadVerified({
      url: sdk.url,
      digest: sdk.hash,
      algorithm: "sha512",
      file: archive,
      what,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    // The archive's root is the SDK itself (dotnet, sdk/, shared/), with no folder around it.
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(archive, unpacked, what, opts.signal);
    if (!fs.existsSync(dotnetExecutable(unpacked))) {
      throw new Error("Unexpected .NET SDK archive layout (dotnet missing)");
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(unpacked, target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed ${what}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
