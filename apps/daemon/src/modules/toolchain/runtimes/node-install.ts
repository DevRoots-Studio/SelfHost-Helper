import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { checksumFor, nodeArchive } from "./node-releases.js";

/** Written last, so a half-finished install is never mistaken for a complete one. */
export const INSTALL_MARKER = ".selfhost-installed";

export interface InstallOptions {
  version: string;
  /** `<dataDir>/runtimes/node` */
  dir: string;
  mirror: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
  platform?: string;
  arch?: string;
}

export function installedNodeDir(dir: string, version: string): string | undefined {
  const target = path.join(dir, version);
  return fs.existsSync(path.join(target, INSTALL_MARKER)) ? target : undefined;
}

/** Versions installed under `dir`, newest first. */
export function installedNodeVersions(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && installedNodeDir(dir, v))
    .sort((a, b) => {
      const pa = a.split(".").map(Number);
      const pb = b.split(".").map(Number);
      for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pb[i] ?? 0) - (pa[i] ?? 0);
      return 0;
    });
}

/** bsdtar ships with Windows 10+ and extracts zip; Git's GNU tar on PATH can't. */
const tarCommand = () =>
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";

function extract(archive: string, into: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(tarCommand(), ["-xf", archive, "-C", into], { signal, windowsHide: true }, (error) =>
      error
        ? reject(new Error(`Couldn't unpack Node: ${error.message}`, { cause: error }))
        : resolve(),
    );
  });
}

/**
 * Download an official Node build, verify it against the release's SHASUMS256.txt and unpack it
 * to `<dir>/<version>` (10-toolchain "managed downloads"). Idempotent.
 */
export async function installNode(opts: InstallOptions): Promise<string> {
  const done = installedNodeDir(opts.dir, opts.version);
  if (done) return done;

  const archive = nodeArchive(
    opts.version,
    opts.platform ?? process.platform,
    opts.arch ?? process.arch,
  );
  const base = `${opts.mirror.replace(/\/+$/, "")}/v${opts.version}`;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const sums = await opts.fetch(`${base}/SHASUMS256.txt`, { signal: opts.signal });
    if (!sums.ok)
      throw new Error(`Couldn't get Node ${opts.version} checksums (HTTP ${sums.status})`);
    const expected = checksumFor(await sums.text(), archive.file);
    if (!expected) throw new Error(`No checksum published for ${archive.file}`);

    opts.log(`Downloading Node ${opts.version}…`);
    const response = await opts.fetch(`${base}/${archive.file}`, { signal: opts.signal });
    if (!response.ok || !response.body) {
      throw new Error(`Couldn't download Node ${opts.version} (HTTP ${response.status})`);
    }
    const file = path.join(work, archive.file);
    const hash = crypto.createHash("sha256");
    const total = Number(response.headers.get("content-length")) || 0;
    let received = 0;
    let reported = 0;
    const body = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
    body.on("data", (chunk: Buffer) => {
      hash.update(chunk);
      received += chunk.length;
      const pct = total ? Math.floor((received / total) * 100) : 0;
      if (pct >= reported + 25 && pct < 100) {
        reported = pct;
        opts.log(`Downloading Node ${opts.version}… ${pct}%`);
      }
    });
    await pipeline(body, fs.createWriteStream(file), { signal: opts.signal });

    const actual = hash.digest("hex");
    if (actual !== expected) {
      throw new Error(
        `Node ${opts.version} download is corrupted (checksum mismatch); not installed`,
      );
    }
    opts.log(`Verified Node ${opts.version}; unpacking…`);
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await extract(file, unpacked, opts.signal);
    const folder = path.join(unpacked, archive.folder);
    if (!fs.existsSync(folder))
      throw new Error(`Unexpected Node archive layout (${archive.folder} missing)`);

    const target = path.join(opts.dir, opts.version);
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(folder, target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed Node ${opts.version}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Where the node executable and npm live inside an installed (official) Node folder. */
export function nodeLayout(root: string, platform = process.platform) {
  const win = platform === "win32";
  const modules = win ? path.join(root, "node_modules") : path.join(root, "lib", "node_modules");
  return {
    binDir: win ? root : path.join(root, "bin"),
    node: win ? path.join(root, "node.exe") : path.join(root, "bin", "node"),
    npmCli: path.join(modules, "npm", "bin", "npm-cli.js"),
    npxCli: path.join(modules, "npm", "bin", "npx-cli.js"),
  };
}
