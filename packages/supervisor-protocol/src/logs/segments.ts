import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

/** A segment on disk: live (`.ndjson`) or compressed once rotated (`.ndjson.zst`, ADR-0028). */
export const SEGMENT_FILE = /^(\d{8})-(\d+)\.ndjson(\.zst)?$/;
export const COMPRESSED_SUFFIX = ".zst";

/**
 * Segment names as if uncompressed (`<yyyymmdd>-<seq>.ndjson`), oldest first. A segment that exists
 * both ways (compression in progress) is listed once. Names are also what cursors refer to, so a
 * cursor stays valid after its segment is compressed.
 */
export function listSegments(dir: string): string[] {
  try {
    const names = new Set<string>();
    for (const file of fs.readdirSync(dir)) {
      if (SEGMENT_FILE.test(file)) {
        names.add(
          file.endsWith(COMPRESSED_SUFFIX) ? file.slice(0, -COMPRESSED_SUFFIX.length) : file,
        );
      }
    }
    return [...names].sort();
  } catch {
    return [];
  }
}

/** A segment's uncompressed bytes, or undefined if it's gone or unreadable. */
export function readSegment(dir: string, name: string): Buffer | undefined {
  const file = path.join(dir, name);
  try {
    return fs.readFileSync(file);
  } catch {
    // Not live (any more): it may have just been compressed.
  }
  try {
    return zlib.zstdDecompressSync(fs.readFileSync(file + COMPRESSED_SUFFIX));
  } catch {
    return undefined;
  }
}

/** Replace a live segment with its compressed copy. Written aside first, so a crash loses nothing. */
export function compressSegment(dir: string, name: string): boolean {
  const file = path.join(dir, name);
  const target = file + COMPRESSED_SUFFIX;
  try {
    const packed = zlib.zstdCompressSync(fs.readFileSync(file));
    fs.writeFileSync(`${target}.tmp`, packed);
    fs.renameSync(`${target}.tmp`, target);
    fs.rmSync(file, { force: true });
    return true;
  } catch {
    fs.rmSync(`${target}.tmp`, { force: true });
    return false;
  }
}

/** Compress every live segment but the newest (which may still be written to). */
export function compressRotated(dir: string): void {
  const live = listSegments(dir);
  live.pop();
  for (const name of live) {
    if (fs.existsSync(path.join(dir, name))) compressSegment(dir, name);
  }
}

export interface RetentionPolicy {
  /** Delete segments last written longer ago than this. */
  maxAgeMs: number;
  /** Then delete the oldest until the logs fit in this many bytes. */
  maxBytes: number;
}

/**
 * Apply retention to one service's logs. The newest segment is always kept (it may be live).
 * Returns how many segments were deleted.
 */
export function pruneLogs(dir: string, policy: RetentionPolicy, now = Date.now()): number {
  const entries = listSegments(dir).flatMap((name) => {
    for (const file of [name, name + COMPRESSED_SUFFIX]) {
      try {
        const stat = fs.statSync(path.join(dir, file));
        return [{ file, size: stat.size, mtime: stat.mtimeMs }];
      } catch {
        // try the other form
      }
    }
    return [];
  });
  let total = entries.reduce((n, e) => n + e.size, 0);
  entries.pop();
  let removed = 0;
  for (const entry of entries) {
    const tooOld = now - entry.mtime > policy.maxAgeMs;
    if (!tooOld && total <= policy.maxBytes) break;
    // Oldest first; a segment inside the age limit can still go for size.
    fs.rmSync(path.join(dir, entry.file), { force: true });
    total -= entry.size;
    removed++;
  }
  return removed;
}
