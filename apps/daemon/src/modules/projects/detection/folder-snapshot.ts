import fs from "node:fs";
import path from "node:path";
import type { SourceSnapshot } from "@selfhost/plugin-sdk";

/** Never worth indexing: dependencies, VCS data, framework caches. */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".next",
  ".nuxt",
  ".svelte-kit",
  ".turbo",
  ".cache",
  ".parcel-cache",
  ".output",
  "coverage",
  "__pycache__",
  ".venv",
  ".selfhost",
  "venv",
  "target",
]);
/** Installed dependencies kept in a folder whose own name is too common to skip everywhere. */
const SKIP_PATHS = new Set(["vendor/bundle"]);

const MAX_FILES = 20_000;
const MAX_DEPTH = 6;
const MAX_TEXT_BYTES = 1024 * 1024;

/**
 * A read-only snapshot of a local folder for detectors (09-detection-pipeline): the file index
 * (POSIX paths, junk folders skipped) and small text reads that cannot leave the folder.
 */
export function folderSnapshot(root: string): SourceSnapshot {
  const absoluteRoot = path.resolve(root);
  const files: string[] = [];
  const walk = (dir: string, prefix: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP_DIRS.has(entry.name) && !SKIP_PATHS.has(rel)) {
          walk(path.join(dir, entry.name), rel, depth + 1);
        }
      } else if (entry.isFile()) {
        files.push(rel);
      }
      // Symlinks are skipped: they could point outside the folder.
    }
  };
  walk(absoluteRoot, "", 0);
  files.sort();
  const known = new Set(files);

  return {
    files,
    folderName: path.basename(absoluteRoot),
    readText(relativePath) {
      if (!known.has(relativePath)) return Promise.resolve(undefined);
      const file = path.join(absoluteRoot, ...relativePath.split("/"));
      try {
        if (fs.statSync(file).size > MAX_TEXT_BYTES) return Promise.resolve(undefined);
        return Promise.resolve(fs.readFileSync(file, "utf8"));
      } catch {
        return Promise.resolve(undefined);
      }
    },
  };
}
