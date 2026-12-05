/**
 * Counts failed attempts per caller address in a sliding window. Setup and invite codes are
 * 60-bit and single-use, so guessing one is hopeless; this keeps an exposed port from being
 * hammered anyway (database writes, audit noise). Only failures count, so someone who types
 * their code right is never slowed down.
 */
export class AttemptLimiter {
  readonly #failures = new Map<string, number[]>();

  constructor(
    private readonly options: {
      maxFailures: number;
      windowMs: number;
      /** Addresses remembered at once; the oldest are forgotten first. */
      maxAddresses?: number;
      now?: () => number;
    },
  ) {}

  /** Seconds until `address` may try again, or undefined when it may now. */
  retryAfter(address: string): number | undefined {
    const recent = this.#recent(address);
    if (recent.length < this.options.maxFailures) return undefined;
    const oldest = recent[recent.length - this.options.maxFailures]!;
    return Math.max(1, Math.ceil((oldest + this.options.windowMs - this.#now()) / 1000));
  }

  fail(address: string): void {
    const recent = this.#recent(address);
    recent.push(this.#now());
    // Re-insert so the map's order is least recently failed first.
    this.#failures.delete(address);
    this.#failures.set(address, recent.slice(-this.options.maxFailures));
    const max = this.options.maxAddresses ?? 10_000;
    for (const key of this.#failures.keys()) {
      if (this.#failures.size <= max) break;
      this.#failures.delete(key);
    }
  }

  #recent(address: string): number[] {
    const since = this.#now() - this.options.windowMs;
    const kept = (this.#failures.get(address) ?? []).filter((t) => t > since);
    if (kept.length === 0) this.#failures.delete(address);
    return kept;
  }

  #now(): number {
    return (this.options.now ?? Date.now)();
  }
}
