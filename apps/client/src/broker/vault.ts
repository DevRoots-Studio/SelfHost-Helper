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
 * Writes are atomic (temp file + rename) so a crash never leaves a half-written file.
 */
export class ConnectionVault {
  readonly #memoryTokens = new Map<string, string>();
  #file: VaultFile = { version: 1, connections: [] };

  constructor(
    private readonly filePath: string,
    private readonly box: SecretBox,
  ) {}

  load(): void {
    if (!fs.existsSync(this.filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8")) as VaultFile;
    if (parsed.version !== 1 || !Array.isArray(parsed.connections)) {
      throw new Error(`Unsupported connections file: ${this.filePath}`);
    }
    this.#file = parsed;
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
    fs.writeFileSync(tmp, JSON.stringify(this.#file, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }
}
