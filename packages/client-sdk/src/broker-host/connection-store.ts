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

/**
 * Where a client keeps its daemon connections and their refresh tokens (ADR-0039, ADR-0061): a
 * file sealed by the OS keychain on computers, by the Android Keystore on phones. Reads answer
 * from memory once loaded; writes resolve when they are on disk, in the order they were asked.
 */
export interface ConnectionStore {
  load(): Promise<void>;
  list(): SavedConnection[];
  refreshToken(id: string): string | undefined;
  save(connection: SavedConnection, refreshToken: string): Promise<void>;
  /** Store a rotated refresh token (ADR-0008). */
  rotate(id: string, refreshToken: string): Promise<void>;
  /** Change a connection's details (not its token). */
  update(id: string, patch: Partial<Pick<SavedConnection, "label" | "customLabel">>): Promise<void>;
  remove(id: string): Promise<void>;
}
