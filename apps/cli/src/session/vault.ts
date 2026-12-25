/**
 * Saved workspace connections for the CLI, with refresh tokens encrypted at rest (AES-256-GCM).
 * Mirrors the desktop client's ConnectionVault (04-client), using the OS keychain when available
 * and an owner-only key file (0600) on headless servers.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const KEYCHAIN_SERVICE = "SelfHost Helper CLI";
const SECRET_VERSION = "v1";

export interface KeychainAdapter {
  get(account: string): string | null;
  set(account: string, value: string): void;
}

export interface SavedWorkspace {
  id: string;
  label: string;
  kind: "local" | "remote";
  /** Local pipe/socket path or remote https://host:port URL. */
  endpoint: string;
  /** Remote workspaces: pinned SHA256:... public key fingerprint (ADR-0010). */
  fingerprint?: string;
  workspaceId: string;
  userId: string;
  deviceId: string;
  customLabel?: boolean;
}

interface StoredWorkspace extends SavedWorkspace {
  refreshToken?: string;
}

interface VaultData {
  version: 1;
  activeId: string | null;
  workspaces: StoredWorkspace[];
}

function encryptSecret(key: Buffer, plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [SECRET_VERSION, iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64")))
    .join(".");
}

function decryptSecret(key: Buffer, sealed: string): string {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== SECRET_VERSION || !iv || !tag || data === undefined) {
    throw new Error("Unrecognised secret format");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString(
    "utf8",
  );
}

/** Optional OS keychain via @napi-rs/keyring (gracefully absent on headless servers). */
export async function probeSystemKeychain(): Promise<KeychainAdapter | undefined> {
  try {
    const pkg = "@napi-rs/keyring";
    const mod = (await import(pkg)) as {
      Entry: new (
        service: string,
        account: string,
      ) => { getPassword(): string | null; setPassword(value: string): void };
    };
    const entry = (account: string) => new mod.Entry(KEYCHAIN_SERVICE, account);
    const adapter: KeychainAdapter = {
      get: (account) => entry(account).getPassword() ?? null,
      set: (account, value) => entry(account).setPassword(value),
    };
    adapter.get("probe");
    return adapter;
  } catch {
    return undefined;
  }
}

function decodeKey(raw: string, source: string): Buffer {
  const buf = Buffer.from(raw.trim(), "base64");
  if (buf.length !== 32) throw new Error(`CLI secret key in ${source} must be 32 bytes (base64).`);
  return buf;
}

function readKeyFile(file: string): Buffer | undefined {
  try {
    return decodeKey(fs.readFileSync(file, "utf8"), file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function writeKeyFile(dir: string, file: string, key: Buffer): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.writeFileSync(file, key.toString("base64"), { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

function keychainAccount(configDir: string): string {
  const hash = crypto
    .createHash("sha256")
    .update(path.resolve(configDir))
    .digest("hex")
    .slice(0, 16);
  return `cli-secret-key:${hash}`;
}

async function loadVaultKey(
  configDir: string,
  env: NodeJS.ProcessEnv,
  keychain?: KeychainAdapter,
): Promise<Buffer> {
  if (env.SELFHOST_CLI_SECRET_KEY) {
    return decodeKey(env.SELFHOST_CLI_SECRET_KEY, "SELFHOST_CLI_SECRET_KEY");
  }
  const keyFile = path.join(configDir, "cli-secret.key");
  const fromFile = readKeyFile(keyFile);
  if (keychain) {
    const account = keychainAccount(configDir);
    try {
      const stored = keychain.get(account);
      if (stored) {
        const key = decodeKey(stored, "the keychain");
        if (fromFile && !key.equals(fromFile)) return fromFile;
        if (fromFile) fs.rmSync(keyFile, { force: true });
        return key;
      }
      const key = fromFile ?? crypto.randomBytes(32);
      keychain.set(account, key.toString("base64"));
      if (keychain.get(account) === key.toString("base64")) {
        if (fromFile) fs.rmSync(keyFile, { force: true });
        return key;
      }
    } catch {
      // Keychain locked or unavailable: fall through to file.
    }
  }
  if (fromFile) return fromFile;
  const generated = crypto.randomBytes(32);
  writeKeyFile(configDir, keyFile, generated);
  return readKeyFile(keyFile) ?? generated;
}

export interface CliVaultOptions {
  configDir: string;
  env?: NodeJS.ProcessEnv;
  /** Override keychain probing (pass `null` in tests to skip OS keychain). */
  keychain?: KeychainAdapter | null;
}

/** Persistent workspace + encrypted refresh-token vault for `selfhost`. */
export class CliVault {
  readonly filePath: string;
  readonly #configDir: string;
  readonly #env: NodeJS.ProcessEnv;
  readonly #keychainOverride: KeychainAdapter | null | undefined;
  readonly #tokens = new Map<string, string>();
  #data: VaultData = { version: 1, activeId: null, workspaces: [] };
  #key: Buffer | undefined;
  #loaded = false;

  constructor(options: CliVaultOptions) {
    this.#configDir = options.configDir;
    this.filePath = path.join(options.configDir, "workspaces.json");
    this.#env = options.env ?? process.env;
    this.#keychainOverride = options.keychain;
  }

  async load(): Promise<void> {
    if (this.#loaded) return;
    const keychain =
      this.#keychainOverride === null
        ? undefined
        : (this.#keychainOverride ?? (await probeSystemKeychain()));
    this.#key = await loadVaultKey(this.#configDir, this.#env, keychain);
    this.#read();
    this.#tokens.clear();
    for (const entry of this.#data.workspaces) {
      if (!entry.refreshToken) continue;
      try {
        this.#tokens.set(entry.id, decryptSecret(this.#key, entry.refreshToken));
      } catch {
        // Key changed or token corrupted; keep workspace metadata so local can re-sign-in.
        delete entry.refreshToken;
      }
    }
    this.#loaded = true;
  }

  list(): SavedWorkspace[] {
    return this.#data.workspaces.map(({ refreshToken: _t, ...ws }) => ({ ...ws }));
  }

  activeId(): string | null {
    return this.#data.activeId;
  }

  active(): SavedWorkspace | undefined {
    const list = this.list();
    if (this.#data.activeId) {
      const found = list.find((w) => w.id === this.#data.activeId);
      if (found) return found;
    }
    return list[0];
  }

  /** Find a workspace by exact ID, exact label (case-insensitive), or unique prefix. */
  find(query: string): SavedWorkspace | undefined {
    const trimmed = query.trim();
    const lower = trimmed.toLowerCase();
    const list = this.list();
    const exact =
      list.find((w) => w.id === trimmed || w.workspaceId === trimmed) ??
      list.find((w) => w.label.toLowerCase() === lower);
    if (exact) return exact;
    const prefix = list.filter(
      (w) => w.id.startsWith(trimmed) || w.label.toLowerCase().startsWith(lower),
    );
    return prefix.length === 1 ? prefix[0] : undefined;
  }

  refreshToken(id: string): string | undefined {
    return this.#tokens.get(id);
  }

  save(workspace: SavedWorkspace, refreshToken: string, opts: { activate?: boolean } = {}): void {
    const key = this.#requireKey();
    const sealed = encryptSecret(key, refreshToken);
    const others = this.#data.workspaces.filter((w) => w.id !== workspace.id);
    this.#data.workspaces = [...others, { ...workspace, refreshToken: sealed }];
    this.#tokens.set(workspace.id, refreshToken);
    if (opts.activate || !this.#data.activeId) {
      this.#data.activeId = workspace.id;
    }
    this.#write();
  }

  rotate(id: string, refreshToken: string): void {
    const entry = this.#data.workspaces.find((w) => w.id === id);
    if (!entry) return;
    const key = this.#requireKey();
    entry.refreshToken = encryptSecret(key, refreshToken);
    this.#tokens.set(id, refreshToken);
    this.#write();
  }

  setActive(id: string): SavedWorkspace {
    const entry = this.#data.workspaces.find((w) => w.id === id);
    if (!entry) throw new Error(`Unknown workspace "${id}".`);
    this.#data.activeId = id;
    this.#write();
    const { refreshToken: _t, ...ws } = entry;
    return { ...ws };
  }

  update(
    id: string,
    patch: Partial<Pick<SavedWorkspace, "label" | "customLabel">>,
  ): SavedWorkspace | undefined {
    const entry = this.#data.workspaces.find((w) => w.id === id);
    if (!entry) return undefined;
    Object.assign(entry, patch);
    this.#write();
    const { refreshToken: _t, ...ws } = entry;
    return { ...ws };
  }

  remove(id: string): boolean {
    const before = this.#data.workspaces.length;
    this.#data.workspaces = this.#data.workspaces.filter((w) => w.id !== id);
    this.#tokens.delete(id);
    if (this.#data.workspaces.length === before) return false;
    if (this.#data.activeId === id) {
      this.#data.activeId = this.#data.workspaces[0]?.id ?? null;
    }
    this.#write();
    return true;
  }

  #requireKey(): Buffer {
    if (!this.#key) throw new Error("Vault not loaded");
    return this.#key;
  }

  #read(): void {
    if (!fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<VaultData>;
      if (parsed?.version === 1 && Array.isArray(parsed.workspaces)) {
        this.#data = {
          version: 1,
          activeId: typeof parsed.activeId === "string" ? parsed.activeId : null,
          workspaces: parsed.workspaces,
        };
        return;
      }
    } catch {
      // Unreadable vault file: preserve it aside rather than losing data.
    }
    const aside = `${this.filePath}.unreadable-${Date.now()}`;
    fs.renameSync(this.filePath, aside);
  }

  #write(): void {
    fs.mkdirSync(this.#configDir, { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.#data, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.filePath);
  }
}
