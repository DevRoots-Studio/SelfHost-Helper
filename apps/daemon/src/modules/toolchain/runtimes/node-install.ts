import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";
import { checksumFor, nodeArchive } from "./node-releases.js";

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

    const file = path.join(work, archive.file);
    await downloadVerified({
      url: `${base}/${archive.file}`,
      digest: expected,
      file,
      what: `Node ${opts.version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    opts.log(`Verified Node ${opts.version}; unpacking…`);
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(file, unpacked, "Node", opts.signal);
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

/**
 * The install folder of a Node already on this computer, when it has npm beside it (official
 * builds, nvm, Homebrew, the installers). Its npm then runs as a script with that node, like a
 * managed one: on Windows, npm is a .cmd file that can't be spawned directly.
 */
export function systemNodeRoot(
  executable: string,
  platform = process.platform,
): string | undefined {
  let real: string;
  try {
    real = fs.realpathSync(executable);
  } catch {
    return undefined;
  }
  const root = platform === "win32" ? path.dirname(real) : path.dirname(path.dirname(real));
  return fs.existsSync(nodeLayout(root, platform).npmCli) ? root : undefined;
}
