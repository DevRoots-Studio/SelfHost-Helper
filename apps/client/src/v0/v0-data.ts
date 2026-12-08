import fs from "node:fs";
import path from "node:path";

/**
 * What SelfHost Helper v0 saved on this computer (ADR-0017), read for the V1 importer. V1 installs
 * over v0 with the same app id and product name, so v0's files are in V1's own Electron data
 * folder:
 *
 * - `data.json` (st.db's JSON driver): `{ "projects": "<JSON>", "categories": "<JSON>" }`, where
 *   each value is a JSON string of `{ "<id>": row }`.
 * - `projects.sqlite` on installs older than st.db: v0 converts it to `data.json` the next time it
 *   opens, so V1 only says so.
 *
 * Nothing here writes to v0's files.
 */

export const V0_DATA_FILE = "data.json";
export const V0_LEGACY_SQLITE = "projects.sqlite";

export interface V0Category {
  /** v0's numeric id, as a string. */
  id: string;
  name: string;
  order: number;
}

export interface V0Project {
  /** v0's numeric id, as a string. */
  id: string;
  /** Stable across v0's renames and reorders; what the importer remembers. */
  uuid: string;
  name: string;
  path: string;
  /** The shell command v0 ran, e.g. "npm start". */
  script: string;
  autoStart: boolean;
  env: { key: string; value: string }[];
  /** Settings v0 kept as text it couldn't read as JSON; shown so they aren't lost silently. */
  rawEnv: string | null;
  description: string | null;
  categoryId: string | null;
  order: number;
  /** "node" or "python". */
  type: string;
  /** v0's runtime picks, e.g. "v20.11.0" and "3.12.0"; null = the computer's own. */
  nodeVersion: string | null;
  pythonVersion: string | null;
  tunnel: {
    mode: "quick" | "token";
    port: number;
    autoStart: boolean;
    /** The named tunnel's token, decrypted; null when there's none or it can't be read. */
    token: string | null;
    /** A token was saved but couldn't be decrypted on this computer. */
    tokenUnreadable: boolean;
  };
}

export type V0Snapshot =
  | { found: false }
  | { found: true; legacyOnly: true; file: string }
  | {
      found: true;
      legacyOnly: false;
      file: string;
      categories: V0Category[];
      projects: V0Project[];
      /** Rows that couldn't be read, with why. */
      skipped: string[];
    };

/** Decrypts a v0 secret (Electron safeStorage, base64); throws when it can't. */
export type V0Decrypt = (base64: string) => Promise<string>;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const num = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const idOf = (v: unknown): string | null =>
  typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" && v ? v : null;

/** A st.db table: a JSON string (or, defensively, an object) of `{ id: row }`. */
function tableRows(value: unknown): [string, Record<string, unknown>][] {
  let table: unknown = value;
  if (typeof value === "string") {
    try {
      table = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!table || typeof table !== "object" || Array.isArray(table)) return [];
  return Object.entries(table as Record<string, unknown>).filter(
    (e): e is [string, Record<string, unknown>] =>
      !!e[1] && typeof e[1] === "object" && !Array.isArray(e[1]),
  );
}

const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** v0's env: an object, a JSON string of one, or raw text it couldn't parse. */
function envOf(value: unknown): { env: V0Project["env"]; rawEnv: string | null } {
  let env: unknown = value;
  if (typeof value === "string") {
    if (!value.trim()) return { env: [], rawEnv: null };
    try {
      env = JSON.parse(value);
    } catch {
      return { env: [], rawEnv: value };
    }
  }
  if (!env || typeof env !== "object" || Array.isArray(env)) return { env: [], rawEnv: null };
  const record = env as Record<string, unknown>;
  // v0 kept unreadable text under __raw.
  const rawEnv = typeof record.__raw === "string" ? record.__raw : null;
  const vars = Object.entries(record)
    .filter(([key]) => key !== "__raw" && ENV_KEY.test(key))
    .map(([key, v]) => ({ key, value: v == null ? "" : String(v) }));
  return { env: vars, rawEnv };
}

/** Cloudflare tunnel tokens are base64 JSON: they start with `eyJ`. */
const looksLikeToken = (s: string) => /^eyJ[A-Za-z0-9+/=_-]{20,}$/.test(s.trim());

async function tokenOf(
  stored: string | null,
  decrypt: V0Decrypt,
): Promise<{ token: string | null; tokenUnreadable: boolean }> {
  if (!stored) return { token: null, tokenUnreadable: false };
  // v0 saved it as plain text when the keychain wasn't available.
  if (looksLikeToken(stored)) return { token: stored.trim(), tokenUnreadable: false };
  try {
    const plain = (await decrypt(stored)).trim();
    return plain
      ? { token: plain, tokenUnreadable: false }
      : { token: null, tokenUnreadable: false };
  } catch {
    return { token: null, tokenUnreadable: true };
  }
}

/** Reads v0's data from its Electron data folder. Never throws for a damaged file. */
export async function readV0Data(dir: string, decrypt: V0Decrypt): Promise<V0Snapshot> {
  const file = path.join(dir, V0_DATA_FILE);
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    const legacy = path.join(dir, V0_LEGACY_SQLITE);
    return fs.existsSync(legacy)
      ? { found: true, legacyOnly: true, file: legacy }
      : { found: false };
  }
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return {
      found: true,
      legacyOnly: false,
      file,
      categories: [],
      projects: [],
      skipped: [`${V0_DATA_FILE} isn't valid JSON`],
    };
  }
  // V1's own files never look like this; without v0's tables there's nothing to import.
  const tables = (root && typeof root === "object" ? root : {}) as Record<string, unknown>;
  if (!("projects" in tables) && !("categories" in tables)) return { found: false };

  const skipped: string[] = [];
  const categories: V0Category[] = [];
  for (const [key, row] of tableRows(tables.categories)) {
    const id = idOf(row.id) ?? key;
    const name = str(row.name)?.trim();
    if (!name) {
      skipped.push(`group ${id} has no name`);
      continue;
    }
    categories.push({ id, name: name.slice(0, 60), order: num(row.order, 0) });
  }
  categories.sort((a, b) => a.order - b.order);

  const projects: V0Project[] = [];
  for (const [key, row] of tableRows(tables.projects)) {
    const id = idOf(row.id) ?? key;
    const name = str(row.name)?.trim() ?? "";
    const folder = str(row.path)?.trim() ?? "";
    if (!name || !folder) {
      skipped.push(`app ${name || id} has no ${name ? "folder" : "name"}`);
      continue;
    }
    const { env, rawEnv } = envOf(row.env);
    const mode = row.tunnelMode === "token" ? "token" : "quick";
    projects.push({
      id,
      uuid: str(row.uuid) ?? `v0-id-${id}`,
      name,
      path: folder,
      script: str(row.script)?.trim() || "npm start",
      autoStart: row.autoStart === true || row.autoStart === 1,
      env,
      rawEnv,
      description: str(row.description)?.trim() || null,
      categoryId: idOf(row.categoryId),
      order: num(row.order, 0),
      type: str(row.type) ?? "node",
      nodeVersion: str(row.nodeVersionId),
      pythonVersion: str(row.pythonVersionId),
      tunnel: {
        mode,
        port: num(row.tunnelPort, 3000),
        autoStart: row.autoStartTunnel === true || row.autoStartTunnel === 1,
        ...(await tokenOf(str(row.encryptedTunnelToken), decrypt)),
      },
    });
  }
  projects.sort((a, b) => a.order - b.order);
  return { found: true, legacyOnly: false, file, categories, projects, skipped };
}

/**
 * Keep a copy of v0's data before the first import (ADR-0017), next to it:
 * `data.v0-backup.json`. Kept once; later imports don't overwrite it.
 */
export function backUpV0Data(dir: string): string | undefined {
  const from = path.join(dir, V0_DATA_FILE);
  const to = path.join(dir, "data.v0-backup.json");
  if (!fs.existsSync(from)) return undefined;
  if (!fs.existsSync(to)) fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
  return to;
}
