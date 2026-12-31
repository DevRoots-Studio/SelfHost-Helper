import type { ConnectionStore, SavedConnection } from "@selfhost/client-sdk/broker-host";
import type { SecretStorePlugin } from "./secret-store.js";

interface Document {
  version: 1;
  connections: (SavedConnection & { refreshToken: string })[];
}

/** How long to wait before asking a Keystore that couldn't answer again. */
const RETRY_MS = 500;

/**
 * This phone's saved workspaces (ADR-0061), tokens included, as one text sealed by the Android
 * Keystore. Kept in memory once loaded; writes go out one at a time, in order, so an older token
 * never lands after a newer one.
 */
export class SealedConnections implements ConnectionStore {
  #connections: Document["connections"] = [];
  #writes: Promise<void> = Promise.resolve();

  constructor(private readonly store: SecretStorePlugin) {}

  async load(): Promise<void> {
    // Not without an answer: starting empty would overwrite workspaces that are still there.
    const { value, lost } = await this.#read();
    if (lost) console.warn("This phone can't open its saved workspaces anymore; starting empty.");
    if (!value) return;
    const saved = JSON.parse(value) as Partial<Document>;
    if (saved.version === 1 && Array.isArray(saved.connections)) {
      this.#connections = saved.connections;
    }
  }

  async #read() {
    for (;;) {
      try {
        return await this.store.read();
      } catch (error) {
        console.warn(String(error));
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
  }

  list(): SavedConnection[] {
    return this.#connections.map(({ refreshToken: _token, ...connection }) => connection);
  }

  refreshToken(id: string): string | undefined {
    return this.#find(id)?.refreshToken;
  }

  save(connection: SavedConnection, refreshToken: string): Promise<void> {
    const others = this.#connections.filter((c) => c.id !== connection.id);
    this.#connections = [...others, { ...connection, refreshToken }];
    return this.#persist();
  }

  rotate(id: string, refreshToken: string): Promise<void> {
    const entry = this.#find(id);
    if (!entry) return this.#writes;
    entry.refreshToken = refreshToken;
    return this.#persist();
  }

  update(
    id: string,
    patch: Partial<Pick<SavedConnection, "label" | "customLabel">>,
  ): Promise<void> {
    const entry = this.#find(id);
    if (!entry) return this.#writes;
    Object.assign(entry, patch);
    return this.#persist();
  }

  remove(id: string): Promise<void> {
    this.#connections = this.#connections.filter((c) => c.id !== id);
    return this.#persist();
  }

  #find(id: string) {
    return this.#connections.find((c) => c.id === id);
  }

  #persist(): Promise<void> {
    const write = () => {
      const document: Document = { version: 1, connections: this.#connections };
      return this.store.write({ value: JSON.stringify(document) });
    };
    this.#writes = this.#writes.then(write, write);
    return this.#writes;
  }
}
