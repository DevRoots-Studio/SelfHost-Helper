import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** Eclipse Temurin builds, listed with their SHA-256 by the Adoptium API (ADR-0040). */
export const ADOPTIUM_API = "https://api.adoptium.net";

export interface TemurinAsset {
  /** `jdk-21.0.5+11`, `jdk8u432-b06` */
  releaseName: string;
  link: string;
  name: string;
  checksum: string;
}

const OS: Record<string, string> = { linux: "linux", darwin: "mac", win32: "windows" };
const ARCH: Record<string, string> = { x64: "x64", arm64: "aarch64" };

/** The API URL for the newest JDK of a feature release (`21`) on this computer. */
export function temurinUrl(api: string, feature: string, platform: string, arch: string): string {
  const os = OS[platform];
  const cpu = ARCH[arch];
  if (!os || !cpu) throw new Error(`Java apps aren't supported on ${platform} ${arch} yet`);
  const query = new URLSearchParams({
    architecture: cpu,
    image_type: "jdk",
    os,
    vendor: "eclipse",
  });
  return `${api.replace(/\/+$/, "")}/v3/assets/latest/${feature}/hotspot?${query}`;
}

/** Reads the API's answer: one asset per matching build. */
export function parseTemurinAssets(json: unknown): TemurinAsset | undefined {
  if (!Array.isArray(json)) return undefined;
  for (const entry of json as {
    release_name?: string;
    binary?: { package?: { link?: string; name?: string; checksum?: string } };
  }[]) {
    const pkg = entry.binary?.package;
    if (entry.release_name && pkg?.link && pkg.name && pkg.checksum) {
      return {
        releaseName: entry.release_name,
        link: pkg.link,
        name: pkg.name,
        checksum: pkg.checksum,
      };
    }
  }
  return undefined;
}

/** The feature release a Temurin build belongs to: `jdk-21.0.5+11` → 21, `jdk8u432-b06` → 8. */
export const featureOf = (releaseName: string) => /^jdk-?(\d+)/.exec(releaseName)?.[1] ?? undefined;

/** Where `bin/java` is inside an unpacked JDK (macOS keeps it under Contents/Home). */
export function javaHomeIn(root: string): string | undefined {
  for (const home of [root, path.join(root, "Contents", "Home")]) {
    if (fs.existsSync(path.join(home, "bin", process.platform === "win32" ? "java.exe" : "java"))) {
      return home;
    }
  }
  return undefined;
}

export const javaExecutable = (home: string, platform: string = process.platform) =>
  path.join(home, "bin", platform === "win32" ? "java.exe" : "java");

/** Complete JDK installs under `<dir>` for a feature release, newest first. */
export function installedJdks(dir: string, feature?: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter(
      (n) =>
        featureOf(n) !== undefined &&
        (!feature || featureOf(n) === feature) &&
        fs.existsSync(path.join(dir, n, INSTALL_MARKER)),
    )
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

/** Download a JDK, verify it, and keep it at `<dir>/<release name>`. Idempotent. */
export async function installJdk(opts: {
  /** `<dataDir>/runtimes/java` */
  dir: string;
  asset: TemurinAsset;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const { asset } = opts;
  const target = path.join(opts.dir, asset.releaseName);
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return target;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  const what = `Java ${asset.releaseName.replace(/^jdk-?/, "")}`;
  try {
    const archive = path.join(work, asset.name);
    await downloadVerified({
      url: asset.link,
      digest: asset.checksum,
      file: archive,
      what,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(archive, unpacked, what, opts.signal);
    const [top] = fs.readdirSync(unpacked);
    if (!top || !javaHomeIn(path.join(unpacked, top))) {
      throw new Error("Unexpected JDK archive layout (bin/java missing)");
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(path.join(unpacked, top), target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed ${what}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
