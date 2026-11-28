import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SECRET_KEY_FILE = "secret.key";
const KEYCHAIN_SERVICE = "SelfHost Helper";

/** The bits of an OS keychain the daemon uses (Windows Credential Manager, macOS Keychain, Secret Service). */
export interface Keychain {
  get(account: string): string | null;
  set(account: string, value: string): void;
}

export type SecretKeySource = "environment" | "keychain" | "file";

export interface LoadedSecretKey {
  key: Buffer;
  source: SecretKeySource;
}

/** The OS keychain, or undefined where there is none (e.g. a Linux server without Secret Service). */
export async function systemKeychain(): Promise<Keychain | undefined> {
  try {
    const { Entry } = await import("@napi-rs/keyring");
    const entry = (account: string) => new Entry(KEYCHAIN_SERVICE, account);
    const keychain: Keychain = {
      get: (account) => entry(account).getPassword() ?? null,
      set: (account, value) => entry(account).setPassword(value),
    };
    keychain.get("probe"); // throws when no keychain service is reachable
    return keychain;
  } catch {
    return undefined;
  }
}

/** One keychain entry per data dir, so several daemons of one user don't share a key. */
export function keychainAccount(dataDir: string): string {
  const id = crypto.createHash("sha256").update(path.resolve(dataDir)).digest("hex").slice(0, 16);
  return `secret-key:${id}`;
}

function decode(value: string, where: string): Buffer {
  const key = Buffer.from(value.trim(), "base64");
  if (key.length !== 32) throw new Error(`The secret key in ${where} must be 32 bytes, base64`);
  return key;
}

/**
 * The key that encrypts secrets at rest (03-daemon core/secrets), kept apart from the database:
 * 1. `SELFHOST_SECRET_KEY` (base64) — servers and containers manage it themselves;
 * 2. the OS keychain — desktops; an existing key file is moved there, and deleted only once the
 *    keychain gives it back;
 * 3. `<dataDir>/secret.key` (owner-only) — where there is no keychain.
 * A key is never replaced: losing it would make every stored secret unreadable.
 */
export async function loadSecretKey(opts: {
  dataDir: string;
  env?: NodeJS.ProcessEnv;
  keychain?: Keychain | undefined;
}): Promise<LoadedSecretKey> {
  const env = opts.env ?? process.env;
  if (env.SELFHOST_SECRET_KEY) {
    return { key: decode(env.SELFHOST_SECRET_KEY, "SELFHOST_SECRET_KEY"), source: "environment" };
  }
  const file = path.join(opts.dataDir, SECRET_KEY_FILE);
  const fromFile = readKeyFile(file);
  const keychain = opts.keychain;
  if (keychain) {
    const account = keychainAccount(opts.dataDir);
    try {
      const stored = keychain.get(account);
      if (stored) {
        if (fromFile && !decode(stored, "the keychain").equals(fromFile)) {
          // Two different keys: keep both and use the file, whose key matches older data.
          return { key: fromFile, source: "file" };
        }
        if (fromFile) fs.rmSync(file, { force: true });
        return { key: decode(stored, "the keychain"), source: "keychain" };
      }
      const key = fromFile ?? crypto.randomBytes(32);
      keychain.set(account, key.toString("base64"));
      if (keychain.get(account) === key.toString("base64")) {
        if (fromFile) fs.rmSync(file, { force: true });
        return { key, source: "keychain" };
      }
      if (!fromFile) writeKeyFile(opts.dataDir, file, key);
      return { key, source: "file" };
    } catch {
      // The keychain refused (locked, no permission): fall through to the file.
    }
  }
  if (fromFile) return { key: fromFile, source: "file" };
  const key = crypto.randomBytes(32);
  writeKeyFile(opts.dataDir, file, key);
  return { key: readKeyFile(file) ?? key, source: "file" };
}

function readKeyFile(file: string): Buffer | undefined {
  try {
    return decode(fs.readFileSync(file, "utf8"), file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function writeKeyFile(dataDir: string, file: string, key: Buffer): void {
  fs.mkdirSync(dataDir, { recursive: true });
  try {
    // "wx": never overwrite a key another process just created (it is read back by the caller).
    fs.writeFileSync(file, key.toString("base64"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}
