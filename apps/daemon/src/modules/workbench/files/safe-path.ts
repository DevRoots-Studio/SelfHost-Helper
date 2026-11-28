import fs from "node:fs";
import path from "node:path";

export class PathError extends Error {}

const within = (root: string, target: string) => {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** The nearest part of `target` that exists, resolved through symlinks. */
function realNearest(target: string): string {
  let current = target;
  for (;;) {
    try {
      return fs.realpathSync.native(current);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

/**
 * Turn a "/"-separated path relative to the app folder into an absolute path that is guaranteed
 * to stay inside it, also through symlinks (16-v0-feature-parity "Path validation hardened").
 */
export function resolveInside(root: string, relative: string): string {
  const parts = relative.split(/[\\/]+/).filter((p) => p !== "" && p !== ".");
  if (parts.includes("..")) throw new PathError("Paths can't go outside the app folder");
  if (parts.some((p) => p.includes("\0"))) throw new PathError("Invalid path");
  const base = path.resolve(root);
  const target = path.resolve(base, ...parts);
  if (!within(base, target)) throw new PathError("Paths can't go outside the app folder");
  const realRoot = realNearest(base);
  if (!within(realRoot, realNearest(target))) {
    throw new PathError("This path points outside the app folder");
  }
  return target;
}

/** The "/"-separated relative form of an absolute path inside `root`. */
export function toRelative(root: string, absolute: string): string {
  return path.relative(path.resolve(root), absolute).split(path.sep).join("/");
}
