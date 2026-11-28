import type { LiveEvent } from "@selfhost/client-sdk";
import type { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { connectBroker } from "../../lib/broker/connect";
import { refresh } from "../../lib/state/registry";
import { deploymentsAtom, projectsAtom } from "../projects/atoms";
import { meAtom, membersAtom } from "./atoms";

/** What to reload for one event. Polling still runs underneath; events make changes show at once. */
export function atomsFor(connectionId: string, event: LiveEvent): Atom.Atom<unknown>[] {
  switch (event.type) {
    case "stream.connected":
      // Anything could have changed while the stream was down.
      return [projectsAtom(connectionId), meAtom(connectionId), membersAtom(connectionId)];
    case "project.changed":
    case "service.status_changed":
      return [projectsAtom(connectionId)];
    case "deployment.state_changed":
      return [projectsAtom(connectionId), deploymentsAtom(`${connectionId}:${event.serviceId}`)];
    case "job.updated":
      return [];
  }
}

/**
 * Listen to a workspace's live events (through the broker) while it's open, and reload what they
 * touch. Events that arrive together cause one reload per atom.
 */
export function useLiveEvents(connectionId: string): void {
  useEffect(() => {
    const controller = new AbortController();
    const pending = new Set<Atom.Atom<unknown>>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      refresh(...pending);
      pending.clear();
    };

    void (async () => {
      // A dropped stream (window reload, broker restart) is retried; polling covers the gap.
      while (!controller.signal.aborted) {
        try {
          const broker = await connectBroker();
          const stream = await broker.events({ connectionId }, { signal: controller.signal });
          for await (const event of stream) {
            for (const atom of atomsFor(connectionId, event)) pending.add(atom);
            timer ??= setTimeout(flush, 100);
          }
        } catch {
          // Unauthorized or unknown connection: the pages show that already.
        }
        await new Promise((r) => setTimeout(r, 5000));
      }
    })();

    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [connectionId]);
}
