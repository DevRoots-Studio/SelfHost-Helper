/** Official Node.js distribution metadata (https://nodejs.org/dist/index.json). */
export const NODE_DIST = "https://nodejs.org/dist";

export interface NodeReleaseEntry {
  /** "v24.11.1" */
  version: string;
  /** Builds available, e.g. "win-x64-zip", "osx-arm64-tar", "linux-x64". */
  files: string[];
}

export interface NodeArchive {
  /** File name in the release folder, e.g. node-v24.11.1-win-x64.zip */
  file: string;
  /** Top-level folder inside the archive. */
  folder: string;
  /** Key in index.json `files` that says this build exists. */
  filesKey: string;
}

const ARCHES: Record<string, string> = { x64: "x64", arm64: "arm64" };

/** The archive for this OS/arch. Linux and macOS use .tar.gz (no xz needed). */
export function nodeArchive(version: string, platform: string, arch: string): NodeArchive {
  const a = ARCHES[arch];
  if (!a) throw new Error(`Managed Node isn't available for the ${arch} architecture`);
  const v = version.replace(/^v/, "");
  switch (platform) {
    case "win32":
      return {
        file: `node-v${v}-win-${a}.zip`,
        folder: `node-v${v}-win-${a}`,
        filesKey: `win-${a}-zip`,
      };
    case "darwin":
      return {
        file: `node-v${v}-darwin-${a}.tar.gz`,
        folder: `node-v${v}-darwin-${a}`,
        filesKey: `osx-${a}-tar`,
      };
    case "linux":
      return {
        file: `node-v${v}-linux-${a}.tar.gz`,
        folder: `node-v${v}-linux-${a}`,
        filesKey: `linux-${a}`,
      };
    default:
      throw new Error(`Managed Node isn't available on ${platform}`);
  }
}

const EXACT = /^\d+\.\d+\.\d+$/;

/**
 * The newest release matching `spec` ("24", "24.11" or an exact "24.11.1") that has a build for
 * this platform. index.json lists newest first.
 */
export function pickNodeRelease(
  releases: readonly NodeReleaseEntry[],
  spec: string,
  filesKey: string,
): string | undefined {
  return releases
    .map((r) => ({ version: r.version.replace(/^v/, ""), files: r.files }))
    .find((r) => versionMatches(r.version, spec) && r.files.includes(filesKey))?.version;
}

/** Expected SHA-256 of `file` from a SHASUMS256.txt body. */
export function checksumFor(shasums: string, file: string): string | undefined {
  for (const line of shasums.split("\n")) {
    const [hash, name] = line.trim().split(/\s+/);
    if (name === file && hash && /^[a-f0-9]{64}$/i.test(hash)) return hash.toLowerCase();
  }
  return undefined;
}

/** Whether `version` satisfies `spec` ("24" / "24.11" / exact). */
/** Even majors from 22 on: the LTS lines we support when an app doesn't ask for a version. */
export function isSupportedLts(version: string): boolean {
  const major = Number(version.replace(/^v/, "").split(".")[0]);
  return Number.isInteger(major) && major >= 22 && major % 2 === 0;
}

export function versionMatches(version: string, spec: string): boolean {
  const wanted = spec.replace(/^v/, "");
  return EXACT.test(wanted)
    ? version === wanted
    : version === wanted || version.startsWith(`${wanted}.`);
}
