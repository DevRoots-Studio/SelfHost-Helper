import semver from "semver";

/** The Node major used when the app doesn't say (current Active LTS). */
export const DEFAULT_NODE_MAJOR = 26;
/** LTS majors we offer, newest first. */
export const LTS_MAJORS = [26, 24, 22] as const;

export interface NodeVersion {
  /** A major ("22") or an exact version ("20.11.1"). */
  version: string;
  /** Where it came from, for the explanation. */
  source: ".node-version" | ".nvmrc" | "package.json engines" | "default";
}

const ALIASES = /^(lts\/.*|node|latest|stable|current)$/i;

/** Read a version file such as `.nvmrc`: "v20.11.1", "20", "lts/iron" (→ default). */
function fromVersionFile(text: string | undefined): string | undefined {
  const value = text?.trim().split(/\s+/)[0]?.replace(/^v/i, "");
  if (!value || ALIASES.test(value)) return undefined;
  if (semver.valid(value)) return value;
  return /^\d+$/.test(value) || /^\d+\.\d+$/.test(value) ? value.split(".")[0] : undefined;
}

/** The newest LTS major that satisfies an `engines.node` range (default first). */
function fromEngines(range: string | undefined): string | undefined {
  if (!range || !semver.validRange(range)) return undefined;
  const candidates = [DEFAULT_NODE_MAJOR, ...LTS_MAJORS.filter((m) => m !== DEFAULT_NODE_MAJOR)];
  const lts = candidates.find((major) => semver.satisfies(`${major}.99.0`, range));
  if (lts) return String(lts);
  const min = semver.minVersion(range);
  return min ? String(min.major) : undefined;
}

/** `.node-version`, then `.nvmrc`, then `engines.node`, then the default. */
export function resolveNodeVersion(input: {
  nodeVersionFile?: string;
  nvmrc?: string;
  engines?: string;
}): NodeVersion {
  const pinned = fromVersionFile(input.nodeVersionFile);
  if (pinned) return { version: pinned, source: ".node-version" };
  const nvm = fromVersionFile(input.nvmrc);
  if (nvm) return { version: nvm, source: ".nvmrc" };
  const engines = fromEngines(input.engines);
  if (engines) return { version: engines, source: "package.json engines" };
  return { version: String(DEFAULT_NODE_MAJOR), source: "default" };
}
