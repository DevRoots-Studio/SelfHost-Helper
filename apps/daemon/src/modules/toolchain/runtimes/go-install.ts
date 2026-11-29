import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** Official Go downloads; `?mode=json` lists the current releases with their SHA-256. */
export const GO_DIST = "https://go.dev/dl";

export interface GoReleaseFile {
  filename: string;
  os: string;
  arch: string;
  version: string;
  sha256: string;
  kind: string;
}

export interface GoRelease {
  /** `go1.27.4` */
  version: string;
  stable: boolean;
  files: GoReleaseFile[];
}

/** `go1.22.3` / `1.22` → [1, 22, 3] / [1, 22, 0]. */
export function goParts(version: string): [number, number, number] | undefined {
  const m = /^(?:go)?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version.trim());
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : undefined;
}

export function compareGo(a: string, b: string): number {
  const pa = goParts(a) ?? [0, 0, 0];
  const pb = goParts(b) ?? [0, 0, 0];
  return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
}

/** `1.22` accepts 1.22.0 and anything newer (Go keeps old code building). */
export const satisfies = (version: string, minimum: string) => compareGo(version, minimum) >= 0;

const GO_OS: Record<string, string> = { linux: "linux", darwin: "darwin", win32: "windows" };
const GO_ARCH: Record<string, string> = { x64: "amd64", arm64: "arm64" };

/** The newest stable release that meets `minimum`, with its archive for this computer. */
export function pickGoRelease(
  releases: readonly GoRelease[],
  minimum: string,
  platform: string,
  arch: string,
): { version: string; file: GoReleaseFile } | undefined {
  const os = GO_OS[platform];
  const cpu = GO_ARCH[arch];
  if (!os || !cpu) throw new Error(`Go apps aren't supported on ${platform} ${arch} yet`);
  const candidates = releases
    .filter((r) => r.stable && satisfies(r.version, minimum))
    .sort((a, b) => compareGo(b.version, a.version));
  for (const release of candidates) {
    const file = release.files.find((f) => f.os === os && f.arch === cpu && f.kind === "archive");
    if (file) return { version: release.version.replace(/^go/, ""), file };
  }
  return undefined;
}

export const goExecutable = (root: string, platform: string = process.platform) =>
  path.join(root, "bin", platform === "win32" ? "go.exe" : "go");

/** Complete installs under `<dir>`, newest first (`1.27.4` …). */
export function installedGoVersions(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((n) => goParts(n) && fs.existsSync(path.join(dir, n, INSTALL_MARKER)))
    .sort((a, b) => compareGo(b, a));
}

/**
 * Download a Go release from the official site, verify it against the SHA-256 in go.dev's own
 * release list, and keep it at `<dir>/<version>` (10-toolchain "managed downloads"). Idempotent.
 */
export async function installGo(opts: {
  /** `<dataDir>/runtimes/go` */
  dir: string;
  version: string;
  file: GoReleaseFile;
  mirror: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const target = path.join(opts.dir, opts.version);
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return target;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const archive = path.join(work, opts.file.filename);
    await downloadVerified({
      url: `${opts.mirror.replace(/\/+$/, "")}/${opts.file.filename}`,
      digest: opts.file.sha256,
      file: archive,
      what: `Go ${opts.version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(archive, unpacked, `Go ${opts.version}`, opts.signal);
    const root = path.join(unpacked, "go");
    if (!fs.existsSync(path.join(root, "bin"))) {
      throw new Error("Unexpected Go archive layout (go/bin missing)");
    }
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(root, target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed Go ${opts.version}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
