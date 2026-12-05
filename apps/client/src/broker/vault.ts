import fs from "node:fs";
import path from "node:path";

/** Encrypts secrets with the OS keychain (Electron's async `safeStorage`; injected for tests). */
export interface SecretBox {
  /** False when the OS offers no keychain: secrets are then kept in memory only. */
  available(): Promise<boolean>;
  encrypt(plain: string): Promise<string>;
  /**
   * The plain text, and whether the OS wants it sealed again (its key was rotated). Rejects with
   * a {@link KeychainUnavailable} while the keychain is locked, and with any other error when the
   * cipher can't be read at all.
   */
  decrypt(cipher: string): Promise<{ plain: string; reseal: boolean }>;
}

/** The keychain can't be used right now (e.g. locked); what it holds is still good. */
export class KeychainUnavailable extends Error {}

export interface SavedConnection {
  id: string;
  label: string;
  kind: "local" | "remote";
  /** Pipe/socket path for local daemons, https URL for remote ones. */
  endpoint: string;
  /** Remote daemons: the `SHA256:…` public key pinned when joining (ADR-0010). */
  fingerprint?: string;
  workspaceId: string;
  userId: string;
  deviceId: string;
  /** The person named it on this device: the engine's workspace name no longer replaces it. */
  customLabel?: boolean;
}

interface VaultFile {
  version: 1;
  connections: (SavedConnection & { refreshToken?: string })[];
}

/**
 * The client's saved daemon connections (04-client). Refresh tokens are stored only encrypted by
 * the OS keychain; without one they live in memory and the device must pair again after a restart.
 * Writes are atomic (temp file flushed to disk, then renamed) so a crash or a full disk never
 * leaves a half-written file. A file that can't be read anyway is set aside, never deleted, and
 * the client starts without saved connections instead of not starting at all.
 *
 * Tokens are decrypted once, on `load`, and kept in memory; writes seal new tokens and go out one
 * at a time, in order, so an older token never lands on disk after a newer one.
 */
export class ConnectionVault {
  /** Every connection's refresh token in plain text, in memory only. */
  readonly #tokens = new Map<string, string>();
  /** Tokens still to be sealed into the file on the next write. */
  readonly #unsealed = new Map<string, string>();
  #file: VaultFile = { version: 1, connections: [] };
  #available = false;
  #writes: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string,
    private readonly box: SecretBox,
  ) {}

  /** Where an unreadable file was moved on the last `load`, if one was. */
  setAside: string | null = null;

  async load(): Promise<void> {
    this.#available = await this.box.available().catch(() => false);
    this.#read();
    let reseal = false;
    for (const entry of this.#file.connections) {
      if (!entry.refreshToken) continue;
      try {
        const opened = await this.box.decrypt(entry.refreshToken);
        this.#tokens.set(entry.id, opened.plain);
        if (opened.reseal && this.#available) {
          this.#unsealed.set(entry.id, opened.plain);
          reseal = true;
        }
      } catch (error) {
        // Locked: keep what's on disk for next time. Otherwise the keychain changed (e.g. an OS
        // reinstall) and the token is gone for good: this device signs in again.
        if (!(error instanceof KeychainUnavailable)) delete entry.refreshToken;
      }
    }
    if (reseal) await this.#persist();
  }

  #read(): void {
    if (!fs.existsSync(this.filePath)) return;
    let parsed: VaultFile | null = null;
    try {
      const value = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as Partial<VaultFile>;
      if (value?.version === 1 && Array.isArray(value.connections)) parsed = value as VaultFile;
    } catch {
      // Empty or cut short (a full disk), or not JSON: set aside below.
    }
    if (parsed) {
      this.#file = parsed;
      return;
    }
    // Kept for a look (or a newer client's format): the person pairs again, nothing is lost.
    const aside = `${this.filePath}.unreadable-${Date.now()}`;
    fs.renameSync(this.filePath, aside);
    this.setAside = aside;
    console.warn(`Couldn't read ${this.filePath}; moved it to ${aside} and started without it.`);
  }

  list(): SavedConnection[] {
    return this.#file.connections.map(({ refreshToken: _token, ...connection }) => connection);
  }

  refreshToken(id: string): string | undefined {
    return this.#tokens.get(id);
  }

  /** Save a connection with its token. Resolves once it's on disk. */
  save(connection: SavedConnection, refreshToken: string): Promise<void> {
    const others = this.#file.connections.filter((c) => c.id !== connection.id);
    this.#file.connections = [...others, { ...connection }];
    this.#setToken(connection.id, refreshToken);
    return this.#persist();
  }

  /** Store a rotated refresh token (ADR-0008). */
  rotate(id: string, refreshToken: string): Promise<void> {
    if (!this.#file.connections.some((c) => c.id === id)) return this.#writes;
    this.#setToken(id, refreshToken);
    return this.#persist();
  }

  /** Change a connection's details (not its token). */
  update(
    id: string,
    patch: Partial<Pick<SavedConnection, "label" | "customLabel">>,
  ): Promise<void> {
    const entry = this.#file.connections.find((c) => c.id === id);
    if (!entry) return this.#writes;
    Object.assign(entry, patch);
    return this.#persist();
  }

  remove(id: string): Promise<void> {
    this.#tokens.delete(id);
    this.#unsealed.delete(id);
    this.#file.connections = this.#file.connections.filter((c) => c.id !== id);
    return this.#persist();
  }

  #setToken(id: string, refreshToken: string): void {
    this.#tokens.set(id, refreshToken);
    const entry = this.#file.connections.find((c) => c.id === id);
    // Without a keychain the token lives in memory only, and an old sealed one mustn't linger.
    if (this.#available) this.#unsealed.set(id, refreshToken);
    else if (entry) delete entry.refreshToken;
  }

  /** Seal what's new, then write the file; one write at a time, in the order asked. */
  #persist(): Promise<void> {
    const run = async () => {
      // A token rotated while another was being sealed is sealed before the file is written.
      while (this.#unsealed.size > 0) {
        for (const [id, plain] of [...this.#unsealed]) {
          const cipher = await this.box.encrypt(plain);
          const entry = this.#file.connections.find((c) => c.id === id);
          if (entry && this.#tokens.get(id) === plain) entry.refreshToken = cipher;
          if (this.#unsealed.get(id) === plain) this.#unsealed.delete(id);
        }
      }
      this.#write();
    };
    this.#writes = this.#writes.then(run, run);
    return this.#writes;
  }

  #write(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.#file, null, 2));
      // On disk before the rename: otherwise a crash can leave the new name on an empty file.
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.filePath);
  }
}
