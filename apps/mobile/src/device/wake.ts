/** Away for less than this, a stream is still alive: switching apps to copy something, say. */
const AWAY_MS = 10_000;

/**
 * Tells when open connections may have died unnoticed: the app comes back after a while (Android
 * freezes apps in the background), or the phone moved to another network.
 */
export class WakeWatch {
  #hiddenAt: number | undefined;

  constructor(
    private readonly wake: () => void,
    private readonly now: () => number = Date.now,
  ) {}

  activeChanged(isActive: boolean): void {
    if (!isActive) {
      this.#hiddenAt ??= this.now();
      return;
    }
    const hiddenAt = this.#hiddenAt;
    this.#hiddenAt = undefined;
    if (hiddenAt !== undefined && this.now() - hiddenAt >= AWAY_MS) this.wake();
  }

  networkChanged(): void {
    this.wake();
  }
}
