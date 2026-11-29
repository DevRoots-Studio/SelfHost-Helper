import type { LiveEvent } from "@selfhost/client-sdk";
import type { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { connectBroker } from "../../lib/broker/connect";
import { setLive } from "../../lib/state/live";
import { refresh } from "../../lib/state/registry";
import { deploymentsAtom, projectsAtom, tunnelAtom } from "../projects/atoms";
import { categoriesAtom } from "../shell/sidebar-state";
import { auditAtom, devicesAtom, invitesAtom, meAtom, membersAtom, rolesAtom } from "./atoms";

/**
 * What to reload for one event. Polling still runs underneath (slower while events flow); events
 * make changes show at once.
 */
export function atomsFor(connectionId: string, event: LiveEvent): Atom.Atom<unknown>[] {
  switch (event.type) {
    case "stream.connected":
      // Anything could have changed while the stream was down.
      return [
        projectsAtom(connectionId),
        meAtom(connectionId),
        membersAtom(connectionId),
        rolesAtom(connectionId),
        invitesAtom(connectionId),
        categoriesAtom(connectionId),
      ];
    case "category.changed":
      return [categoriesAtom(connectionId)];
    case "project.changed":
    case "service.status_changed":
      return [projectsAtom(connectionId)];
    case "deployment.state_changed":
      return [projectsAtom(connectionId), deploymentsAtom(`${connectionId}:${event.serviceId}`)];
    case "job.updated":
      return [];
    case "tunnel.changed":
      return [tunnelAtom(`${connectionId}:${event.serviceId}`)];
    case "team.changed": {
      const audit = auditAtom(connectionId);
      switch (event.change) {
        case "members":
          // Someone's roles changed: maybe mine, and with them what I may do.
          return [membersAtom(connectionId), meAtom(connectionId), audit];
        case "roles":
          return [rolesAtom(connectionId), meAtom(connectionId), audit];
        case "invites":
          return [invitesAtom(connectionId), audit];
        case "devices":
          return [devicesAtom(`${connectionId}:all`), devicesAtom(`${connectionId}:mine`), audit];
      }
    }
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
            if (event.type === "stream.connected") setLive(connectionId, true);
            for (const atom of atomsFor(connectionId, event)) pending.add(atom);
            timer ??= setTimeout(flush, 100);
          }
        } catch {
          // Unauthorized or unknown connection: the pages show that already.
        }
        if (controller.signal.aborted) break;
        // Events stopped: poll at the normal pace again from now on.
        setLive(connectionId, false);
        refresh(projectsAtom(connectionId));
        await new Promise((r) => setTimeout(r, 5000));
      }
    })();

    return () => {
      controller.abort();
      setLive(connectionId, false);
      if (timer) clearTimeout(timer);
    };
  }, [connectionId]);
}
