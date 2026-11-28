import type {
  DomainEvent,
  DomainEventOf,
  DomainEventType,
  DomainEvents,
} from "@selfhost/contracts";

type Handler<E> = (event: E) => void | Promise<void>;

/**
 * The daemon's in-process event bus (ADR-0023). Emitting never waits for subscribers and a
 * failing subscriber never affects the emitter or the other subscribers.
 */
export class EventBus {
  readonly #byType = new Map<DomainEventType, Set<Handler<DomainEvent>>>();
  readonly #any = new Set<Handler<DomainEvent>>();
  readonly #pending = new Set<Promise<void>>();
  readonly #onError: (error: unknown, event: DomainEvent) => void;
  readonly #now: () => number;

  constructor(
    opts: { onError?: (error: unknown, event: DomainEvent) => void; now?: () => number } = {},
  ) {
    this.#onError = opts.onError ?? (() => {});
    this.#now = opts.now ?? Date.now;
  }

  emit<K extends DomainEventType>(type: K, workspaceId: string, data: DomainEvents[K]): void {
    const event = { ...data, type, workspaceId, at: this.#now() } as unknown as DomainEventOf<K>;
    const handlers = [...(this.#byType.get(type) ?? []), ...this.#any];
    for (const handler of handlers) {
      const run = Promise.resolve()
        .then(() => handler(event))
        .catch((error: unknown) => this.#onError(error, event))
        .finally(() => this.#pending.delete(run));
      this.#pending.add(run);
    }
  }

  /** Subscribe to one event type; returns the unsubscribe function. */
  on<K extends DomainEventType>(type: K, handler: Handler<DomainEventOf<K>>): () => void {
    let set = this.#byType.get(type);
    if (!set) this.#byType.set(type, (set = new Set()));
    const h = handler as Handler<DomainEvent>;
    set.add(h);
    return () => set.delete(h);
  }

  /** Subscribe to every event (the client stream, exporters). */
  onAny(handler: Handler<DomainEvent>): () => void {
    this.#any.add(handler);
    return () => this.#any.delete(handler);
  }

  /** Resolves once every subscriber call started so far has finished (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.#pending.size > 0) await Promise.all(this.#pending);
  }
}
