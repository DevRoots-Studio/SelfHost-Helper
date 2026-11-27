import {
  createBrokeredDaemonClient,
  type BrokerClient,
  type DaemonClient,
} from "@selfhost/client-sdk";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { connectBroker } from "./connect";

/** Query keys. Daemon data is namespaced per connection so switching workspaces is instant (04-client). */
export const keys = {
  connections: ["broker", "connections"] as const,
  localStatus: ["broker", "local-status"] as const,
  daemon: (connectionId: string, ...rest: string[]) => ["daemon", connectionId, ...rest] as const,
};

/** The broker client (suspends until the MessagePort is connected). */
export function useBroker(): BrokerClient {
  return useSuspenseQuery({
    queryKey: ["broker", "client"],
    queryFn: connectBroker,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;
}

/** A typed daemon client for one connection, routed through the broker. */
export function useDaemon(connectionId: string): DaemonClient {
  const broker = useBroker();
  return useMemo(() => createBrokeredDaemonClient(broker, connectionId), [broker, connectionId]);
}

/** This device's paired connections (local daemon and remote ones). */
export function useConnections() {
  const broker = useBroker();
  return useSuspenseQuery({
    queryKey: keys.connections,
    queryFn: () => broker.connections.list(),
  }).data;
}

/** One paired connection, or undefined when it isn't paired on this device. */
export function useConnection(connectionId: string) {
  return useConnections().find((c) => c.id === connectionId);
}
