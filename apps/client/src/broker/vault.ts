import fs from "node:fs";
import path from "node:path";

/** Encrypts secrets with the OS keychain (Electron `safeStorage`; injected for tests). */
export interface SecretBox {
  /** False when the OS offers no keychain: secrets are then kept in memory only. */
  readonly available: boolean;
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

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
 */
export class ConnectionVault {
  readonly #memoryTokens = new Map<string, string>();
  #file: VaultFile = { version: 1, connections: [] };

  constructor(
    private readonly filePath: string,
    private readonly box: SecretBox,
  ) {}

  /** Where an unreadable file was moved on the last `load`, if one was. */
  setAside: string | null = null;

  load(): void {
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
    const stored = this.#file.connections.find((c) => c.id === id)?.refreshToken;
    if (stored) {
      try {
        return this.box.decrypt(stored);
      } catch {
        return undefined; // keychain changed (e.g. OS reinstall): pair again
      }
    }
    return this.#memoryTokens.get(id);
  }

  save(connection: SavedConnection, refreshToken: string): void {
    const others = this.#file.connections.filter((c) => c.id !== connection.id);
    this.#file.connections = [
      ...others,
      { ...connection, ...this.#seal(connection.id, refreshToken) },
    ];
    this.#write();
  }

  /** Store a rotated refresh token (ADR-0008). */
  rotate(id: string, refreshToken: string): void {
    const entry = this.#file.connections.find((c) => c.id === id);
    if (!entry) return;
    Object.assign(entry, this.#seal(id, refreshToken));
    this.#write();
  }

  /** Change a connection's details (not its token). */
  update(id: string, patch: Partial<Pick<SavedConnection, "label" | "customLabel">>): void {
    const entry = this.#file.connections.find((c) => c.id === id);
    if (!entry) return;
    Object.assign(entry, patch);
    this.#write();
  }

  remove(id: string): void {
    this.#memoryTokens.delete(id);
    this.#file.connections = this.#file.connections.filter((c) => c.id !== id);
    this.#write();
  }

  #seal(id: string, refreshToken: string): { refreshToken?: string } {
    if (this.box.available) return { refreshToken: this.box.encrypt(refreshToken) };
    this.#memoryTokens.set(id, refreshToken);
    return {};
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
