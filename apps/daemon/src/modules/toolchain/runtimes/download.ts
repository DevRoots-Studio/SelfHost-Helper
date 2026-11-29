import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Written last, so a half-finished install is never mistaken for a complete one. */
export const INSTALL_MARKER = ".selfhost-installed";

/** bsdtar ships with Windows 10+ and extracts zip; Git's GNU tar on PATH can't. */
const tarCommand = () =>
  process.platform === "win32"
    ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";

/** Unpack a .tar.gz, .tar.xz or .zip archive into `into`. */
export function unpack(archive: string, into: string, what: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    execFile(tarCommand(), ["-xf", archive, "-C", into], { signal, windowsHide: true }, (error) =>
      error
        ? reject(new Error(`Couldn't unpack ${what}: ${error.message}`, { cause: error }))
        : resolve(),
    );
  });
}

/**
 * Download `url` to `file`, checking it against a published SHA-256 (or SHA-512) (10-toolchain "managed
 * downloads"). Progress goes to `log` in quarter steps; a mismatch deletes nothing but throws.
 */
export async function downloadVerified(opts: {
  url: string;
  /** Hex digest the file must have (SHA-256 unless `algorithm` says otherwise). */
  digest: string;
  algorithm?: "sha256" | "sha512";
  file: string;
  /** "Node 24.11.1", for messages. */
  what: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<void> {
  opts.log(`Downloading ${opts.what}…`);
  const response = await opts.fetch(opts.url, { signal: opts.signal });
  if (!response.ok || !response.body) {
    throw new Error(`Couldn't download ${opts.what} (HTTP ${response.status})`);
  }
  const hash = crypto.createHash(opts.algorithm ?? "sha256");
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
      opts.log(`Downloading ${opts.what}… ${pct}%`);
    }
  });
  await pipeline(body, fs.createWriteStream(opts.file), { signal: opts.signal });
  if (hash.digest("hex") !== opts.digest.toLowerCase()) {
    throw new Error(`${opts.what} download is corrupted (checksum mismatch); not installed`);
  }
}
