import { EVENT_PERMISSIONS, hasAll, permissionsOf, type DomainEvent } from "@selfhost/contracts";
import type { EventBus } from "../../core/events/event-bus.js";

export interface StreamViewer {
  workspaceId: string;
  isOwner: boolean;
  permissions: bigint;
}

export interface EventStreamOptions {
  bus: EventBus;
  viewer: StreamViewer;
  signal?: AbortSignal;
  /**
   * Re-check who is watching: the current permissions, or undefined to end the stream (token
   * expired, member removed). Runs every `recheckMs`.
   */
  recheck(): Promise<StreamViewer | undefined>;
  recheckMs?: number;
  /** A client this far behind is disconnected (it reconnects and reloads). */
  maxBuffered?: number;
}

/** May this viewer see this event? (05-api-and-transport: filtered per subscriber.) */
export function visibleTo(viewer: StreamViewer, event: DomainEvent): boolean {
  if (event.workspaceId !== viewer.workspaceId) return false;
  if (viewer.isOwner) return true;
  return hasAll(viewer.permissions, permissionsOf(EVENT_PERMISSIONS[event.type]));
}

/** The domain events one viewer may see, as they happen, until aborted or no longer allowed. */
export async function* streamEvents(opts: EventStreamOptions): AsyncGenerator<DomainEvent> {
  let viewer = opts.viewer;
  const maxBuffered = opts.maxBuffered ?? 1000;
  const buffer: DomainEvent[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const notify = () => {
    wake?.();
    wake = undefined;
  };
  const end = () => {
    ended = true;
    notify();
  };

  const off = opts.bus.onAny((event) => {
    if (ended || !visibleTo(viewer, event)) return;
    if (buffer.length >= maxBuffered) return end();
    buffer.push(event);
    notify();
  });
  const timer = setInterval(() => {
    opts.recheck().then(
      (next) => (next ? (viewer = next) : end()),
      () => end(),
    );
  }, opts.recheckMs ?? 15_000);
  timer.unref();
  opts.signal?.addEventListener("abort", end, { once: true });

  try {
    while (true) {
      while (buffer.length > 0 && !ended) yield buffer.shift()!;
      if (ended || opts.signal?.aborted) return;
      await new Promise<void>((resolve) => (wake = resolve));
    }
  } finally {
    off();
    clearInterval(timer);
    opts.signal?.removeEventListener("abort", end);
  }
}
