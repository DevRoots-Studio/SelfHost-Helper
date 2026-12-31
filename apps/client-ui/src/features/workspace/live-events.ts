import type { LiveEvent } from "@selfhost/client-sdk";
import type { Project } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult, type Atom } from "effect/reactivity";
import { useEffect, useRef } from "react";
import { deploymentChanged } from "../projects/deploy-toasts";
import { connectionsAtom } from "../../lib/broker/atoms";
import { connectBroker } from "../../lib/broker/connect";
import { setLive } from "../../lib/state/live";
import { appRegistry, refresh } from "../../lib/state/registry";
import { automationAtom, deploymentsAtom, projectsAtom, tunnelAtom } from "../projects/atoms";
import { categoriesAtom } from "../shell/sidebar-state";
import { remoteAccessAtom, workspaceDomainsAtom } from "../settings/sections/remote-access";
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
        connectionsAtom,
        projectsAtom(connectionId),
        meAtom(connectionId),
        membersAtom(connectionId),
        rolesAtom(connectionId),
        invitesAtom(connectionId),
        categoriesAtom(connectionId),
        workspaceDomainsAtom(connectionId),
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
    case "remoteAccess.changed":
      return [remoteAccessAtom(connectionId), workspaceDomainsAtom(connectionId)];
    case "automation.changed":
      return [
        automationAtom(`${connectionId}:${event.serviceId}`),
        deploymentsAtom(`${connectionId}:${event.serviceId}`),
      ];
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
  const navigate = useNavigate();
  const nav = useRef(navigate);
  nav.current = navigate;
  useEffect(() => {
    const isLocal = () => {
      const result = appRegistry.get(connectionsAtom);
      return (
        AsyncResult.isSuccess(result) &&
        result.value.some((c) => c.id === connectionId && c.kind === "local")
      );
    };
    /** The app a deployment belongs to, from what's loaded (names and URLs for its toast). */
    const context = (serviceId: string) => () => {
      const result = appRegistry.get(projectsAtom(connectionId));
      if (!AsyncResult.isSuccess(result)) return null;
      const project = (result.value as readonly Project[]).find((p) =>
        p.services.some((s) => s.id === serviceId),
      );
      if (!project) return null;
      return {
        name: project.name,
        // Its address is on the engine's computer: only there does it lead to the app.
        open:
          isLocal() && project.services[0]?.url
            ? () => {
                // Read the address when clicked: it's set once the app is up.
                const now = appRegistry.get(projectsAtom(connectionId));
                const url = AsyncResult.isSuccess(now)
                  ? (now.value as readonly Project[])
                      .find((p) => p.id === project.id)
                      ?.services.find((s) => s.id === serviceId)?.url
                  : project.services[0]?.url;
                if (url) window.open(url, "_blank", "noreferrer");
              }
            : undefined,
        showOutput: () =>
          void nav.current({
            to: "/w/$connectionId/p/$projectId/console",
            params: { connectionId, projectId: project.id },
          }),
      };
    };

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
            if (event.type === "deployment.state_changed") {
              deploymentChanged(event, context(event.serviceId));
            }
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
