/**
 * Someone asked the engine to stop (`system.shutdown`, ADR-0058). The entry point closes the app
 * and exits; tests listen instead.
 */
export class ShutdownRequests {
  readonly #listeners = new Set<() => void>();

  onRequest(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  request(): void {
    for (const listener of this.#listeners) listener();
  }
}
