import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * The bundled engine's integrity manifest (ADR-0032). The stage script lists every file of
 * `resources/selfhost` with its SHA-256, and every link with where it leads; release builds sign
 * the manifest with our Ed25519 release key. Before starting the bundled engine, the app checks
 * the signature against the public key built into it, then every file.
 *
 * The signature is what stops someone who changed a file from also rewriting the manifest. In a
 * build without the key the hashes still catch an install that's damaged.
 */

export const MANIFEST_FILE = "manifest.json";
export const SIGNATURE_FILE = "manifest.sig";

export interface EngineManifest {
  format: 1;
  version: string;
  /** Relative path (with `/`) → `sha256:<hex>` for a file, `link:<relative path>` for a link. */
  entries: Record<string, string>;
}

export type IntegrityResult = { ok: true; signed: boolean } | { ok: false; problem: string };

const toPosix = (p: string) => p.split(path.sep).join("/");

async function sha256(file: string): Promise<string> {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
  return `sha256:${hash.digest("hex")}`;
}

/** Run `work` over `items`, `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]!);
  });
  await Promise.all(lanes);
}

/**
 * What's on disk: files (not followed through links) and links, by relative path. Asynchronous:
 * the engine is thousands of files, and the app's window mustn't wait on the listing.
 */
async function walk(
  root: string,
): Promise<{ files: string[]; links: string[]; dirs: Set<string> }> {
  const files: string[] = [];
  const links: string[] = [];
  const dirs = new Set<string>();
  const visit = async (rel: string): Promise<void> => {
    const entries = await fs.promises.readdir(path.join(root, rel), { withFileTypes: true });
    const subdirs: string[] = [];
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) links.push(child);
      else if (entry.isDirectory()) {
        dirs.add(child);
        subdirs.push(child);
      } else if (entry.isFile()) files.push(child);
    }
    for (const child of subdirs) await visit(child);
  };
  await visit("");
  return { files, links, dirs };
}

/** Where a link leads, relative to the (real) root; undefined if it leads outside it. */
function linkTarget(realRoot: string, root: string, rel: string): string | undefined {
  let target: string;
  try {
    target = fs.realpathSync(path.join(root, rel));
  } catch {
    return undefined; // leads nowhere
  }
  const inside = path.relative(realRoot, target);
  if (!inside || inside.startsWith("..") || path.isAbsolute(inside)) return undefined;
  return toPosix(inside);
}

/** Lists a staged engine folder (the manifest and signature themselves excluded). */
export async function buildManifest(root: string, version: string): Promise<EngineManifest> {
  const realRoot = fs.realpathSync(root);
  const { files, links } = await walk(root);
  const entries: Record<string, string> = {};
  for (const rel of links) {
    const target = linkTarget(realRoot, root, rel);
    if (!target) throw new Error(`${rel} links outside the engine folder, or nowhere`);
    entries[rel] = `link:${target}`;
  }
  const listed = files.filter((rel) => rel !== MANIFEST_FILE && rel !== SIGNATURE_FILE);
  await eachLimited(listed, 32, async (rel) => {
    entries[rel] = await sha256(path.join(root, rel));
  });
  const sorted = Object.fromEntries(
    Object.keys(entries)
      .sort()
      .map((k) => [k, entries[k]!]),
  );
  return { format: 1, version, entries: sorted };
}

/** Ed25519 signature of the manifest's exact bytes, base64. */
export function signManifest(bytes: Buffer, privateKeyPem: string): string {
  return crypto.sign(null, bytes, privateKeyPem).toString("base64");
}

const damaged = (what: string): IntegrityResult => ({ ok: false, problem: what });

/** Whether `signature` is the key's Ed25519 signature of `bytes` (false for a bad signature). */
function signedBy(bytes: Buffer, publicKeyPem: string, signature: Buffer): boolean {
  try {
    return crypto.verify(null, bytes, publicKeyPem, signature);
  } catch {
    return false;
  }
}

/**
 * Checks a bundled engine folder against its manifest. With `publicKeyPem` (release builds), the
 * manifest must carry a valid signature by that key.
 */
export async function verifyEngine(root: string, publicKeyPem?: string): Promise<IntegrityResult> {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(path.join(root, MANIFEST_FILE));
  } catch {
    return damaged(`its list of files (${MANIFEST_FILE}) is missing`);
  }
  if (publicKeyPem) {
    let signature: Buffer;
    try {
      signature = Buffer.from(fs.readFileSync(path.join(root, SIGNATURE_FILE), "utf8"), "base64");
    } catch {
      return damaged(`its signature (${SIGNATURE_FILE}) is missing`);
    }
    if (!signedBy(bytes, publicKeyPem, signature)) {
      return damaged("its list of files isn't signed by us");
    }
  }
  let manifest: EngineManifest;
  try {
    manifest = JSON.parse(bytes.toString("utf8")) as EngineManifest;
    if (manifest.format !== 1 || typeof manifest.entries !== "object") throw new Error("format");
  } catch {
    return damaged(`its list of files (${MANIFEST_FILE}) can't be read`);
  }

  const realRoot = fs.realpathSync(root);
  const { files, links, dirs } = await walk(root);
  const expected = manifest.entries;
  // An installer may copy a link's folder instead of keeping the link (Windows junctions). Then
  // the copy's files must match the ones it pointed at.
  const copies = new Map<string, string>(); // copied folder → the folder it pointed at
  const linkSet = new Set(links);
  for (const [rel, value] of Object.entries(expected)) {
    if (!value.startsWith("link:")) continue;
    const target = value.slice("link:".length);
    if (linkSet.has(rel)) {
      if (linkTarget(realRoot, root, rel) !== target) return damaged(`${rel} was changed`);
    } else if (dirs.has(rel)) copies.set(rel, target);
    else return damaged(`${rel} is missing`);
  }
  const unexpectedLink = links.find((rel) => !expected[rel]?.startsWith("link:"));
  if (unexpectedLink) return damaged(`${unexpectedLink} was added`);

  /** The manifest's entry for a file on disk, through the copied folder it may sit in. */
  const entryFor = (rel: string): string | undefined => {
    if (expected[rel]?.startsWith("sha256:")) return expected[rel];
    for (const [copy, target] of copies) {
      if (rel.startsWith(`${copy}/`)) return entryFor(target + rel.slice(copy.length));
    }
    return undefined;
  };
  const seen = new Set<string>();
  const onDisk = files.filter((rel) => rel !== MANIFEST_FILE && rel !== SIGNATURE_FILE);
  for (const rel of onDisk) {
    const entry = entryFor(rel);
    if (!entry) return damaged(`${rel} was added`);
    if (expected[rel]) seen.add(rel);
  }
  for (const [rel, value] of Object.entries(expected)) {
    if (value.startsWith("sha256:") && !seen.has(rel)) return damaged(`${rel} is missing`);
  }
  let problem: string | undefined;
  await eachLimited(onDisk, 32, async (rel) => {
    if (problem) return;
    if ((await sha256(path.join(root, rel))) !== entryFor(rel)) problem ??= `${rel} was changed`;
  });
  if (problem) return damaged(problem);
  return { ok: true, signed: Boolean(publicKeyPem) };
}
