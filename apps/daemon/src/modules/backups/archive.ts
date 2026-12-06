import crypto from "node:crypto";
import { promisify } from "node:util";
import zlib from "node:zlib";
import type { BackupRows } from "@selfhost/db";
import { SecretBox } from "../../core/secrets/secret-box.js";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

export const BACKUP_FORMAT = "selfhost-backup";
const FORMAT_VERSION = 1;
const CHECK = "selfhost-backup";
/** scrypt cost: ~100 ms and 32 MiB, once per backup or restore. */
const KDF = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/**
 * Values sealed with the engine's key (03-daemon core/secrets). In a backup they're sealed with
 * the passphrase's key instead, so the engine's own key never leaves it (ADR-0051).
 */
const SEALED: readonly {
  table: keyof BackupRows;
  column: string;
  when?(row: Record<string, unknown>): boolean;
}[] = [
  { table: "envVars", column: "value", when: (row) => Boolean(row.secret) },
  { table: "tunnels", column: "token" },
  { table: "serviceAutomation", column: "webhookSecret" },
];

export interface BackupManifest {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  /** The engine version that made it. */
  engineVersion: string;
  /** The database schema it was made with (how many migrations had run). */
  schemaVersion: number;
  createdAt: number;
  workspace: { id: string; name: string };
  trigger: "manual" | "scheduled";
}

interface BackupFile extends BackupManifest {
  kdf: { name: "scrypt"; salt: string; N: number; r: number; p: number };
  /** CHECK sealed with the passphrase's key: tells a wrong passphrase from a damaged file. */
  check: string;
  tables: BackupRows;
}

export class BackupError extends Error {
  constructor(
    message: string,
    readonly reason: "format" | "newer" | "passphrase",
  ) {
    super(message);
  }
}

async function boxFor(passphrase: string, salt: Buffer): Promise<SecretBox> {
  return new SecretBox(await scrypt(passphrase.normalize("NFC"), salt, 32, KDF));
}

/** Seal each sealed value with `to`, after opening it with `from`. Returns new rows. */
function reseal(rows: BackupRows, from: SecretBox, to: SecretBox): BackupRows {
  const out = { ...rows };
  for (const { table, column, when } of SEALED) {
    out[table] = (rows[table] ?? []).map((row) => {
      const value = row[column];
      if (typeof value !== "string" || (when && !when(row))) return row;
      return { ...row, [column]: to.encrypt(from.decrypt(value)) };
    });
  }
  return out;
}

/** A backup file: the rows with their secrets sealed by the passphrase, gzipped JSON. */
export async function pack(opts: {
  rows: BackupRows;
  manifest: Omit<BackupManifest, "format" | "formatVersion">;
  engine: SecretBox;
  passphrase: string;
}): Promise<Buffer> {
  const salt = crypto.randomBytes(16);
  const box = await boxFor(opts.passphrase, salt);
  const file: BackupFile = {
    format: BACKUP_FORMAT,
    formatVersion: FORMAT_VERSION,
    ...opts.manifest,
    kdf: { name: "scrypt", salt: salt.toString("base64"), N: KDF.N, r: KDF.r, p: KDF.p },
    check: box.encrypt(CHECK),
    tables: reseal(opts.rows, opts.engine, box),
  };
  return gzip(Buffer.from(JSON.stringify(file)));
}

async function parse(bytes: Buffer): Promise<BackupFile> {
  let file: BackupFile;
  try {
    file = JSON.parse((await gunzip(bytes)).toString("utf8")) as BackupFile;
  } catch {
    throw new BackupError("That isn't a SelfHost Helper backup file.", "format");
  }
  if (file?.format !== BACKUP_FORMAT || typeof file.tables !== "object" || !file.kdf?.salt) {
    throw new BackupError("That isn't a SelfHost Helper backup file.", "format");
  }
  if (file.formatVersion > FORMAT_VERSION) {
    throw new BackupError(
      "This backup was made by a newer SelfHost Helper. Update it first.",
      "newer",
    );
  }
  return file;
}

/** What a backup is, without its passphrase (for the list). */
export async function readManifest(bytes: Buffer): Promise<BackupManifest> {
  const { kdf: _k, check: _c, tables: _t, ...manifest } = await parse(bytes);
  return manifest;
}

/**
 * Open a backup for restoring: checks it's one, that this engine's schema is at least as new,
 * and the passphrase; returns its rows with their secrets sealed by `engine`.
 */
export async function unpack(opts: {
  bytes: Buffer;
  passphrase: string;
  engine: SecretBox;
  schemaVersion: number;
}): Promise<{ manifest: BackupManifest; rows: BackupRows }> {
  const file = await parse(opts.bytes);
  if (file.schemaVersion > opts.schemaVersion) {
    throw new BackupError(
      "This backup was made by a newer SelfHost Helper. Update this engine, then restore it.",
      "newer",
    );
  }
  const box = await boxFor(opts.passphrase, Buffer.from(file.kdf.salt, "base64"));
  try {
    if (box.decrypt(file.check) !== CHECK) throw new Error("check");
  } catch {
    throw new BackupError("That passphrase doesn't open this backup.", "passphrase");
  }
  const { kdf: _k, check: _c, tables, ...manifest } = file;
  return { manifest, rows: reseal(tables, box, opts.engine) };
}
