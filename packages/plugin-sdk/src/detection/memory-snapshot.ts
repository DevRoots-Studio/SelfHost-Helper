import type { SourceSnapshot } from "../interfaces/detector.js";

/** A snapshot over an in-memory file map — for detector tests and previews. */
export function memorySnapshot(
  files: Readonly<Record<string, string>>,
  folderName?: string,
): SourceSnapshot {
  return {
    files: Object.keys(files).sort(),
    readText: (relativePath) => Promise.resolve(files[relativePath]),
    ...(folderName !== undefined && { folderName }),
  };
}

/** Parse a JSON manifest from a snapshot; undefined if missing or invalid. */
export async function readJson<T = unknown>(
  snapshot: SourceSnapshot,
  relativePath: string,
): Promise<T | undefined> {
  const text = await snapshot.readText(relativePath);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}
