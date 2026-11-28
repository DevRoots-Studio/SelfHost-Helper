/**
 * Tells other modules (console, tunnels) that services were deleted so they can stop what they
 * run for them. Listeners must not throw; errors are swallowed so a delete always completes.
 */
export class ServiceRemovals {
  readonly #listeners = new Set<(serviceIds: readonly string[]) => void | Promise<void>>();

  on(listener: (serviceIds: readonly string[]) => void | Promise<void>): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  async emit(serviceIds: readonly string[]): Promise<void> {
    if (serviceIds.length === 0) return;
    await Promise.all(
      [...this.#listeners].map(async (listener) => {
        try {
          await listener(serviceIds);
        } catch {
          // a failing listener must not block removing the app
        }
      }),
    );
  }
}
