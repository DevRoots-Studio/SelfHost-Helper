import { createBrokeredDaemonClient, type DaemonClient } from "@selfhost/client-sdk";
import { Atom } from "effect/reactivity";
import { useRemote, remote } from "../state/remote";
import { connectBroker } from "./connect";

const clients = new Map<string, DaemonClient>();

/** A typed daemon client for one connection, routed through the broker (04-client). */
export async function daemon(connectionId: string): Promise<DaemonClient> {
  const broker = await connectBroker();
  let client = clients.get(connectionId);
  if (!client) {
    client = createBrokeredDaemonClient(broker, connectionId);
    clients.set(connectionId, client);
  }
  return client;
}

/** This device's paired connections; polled so connection state (online/offline) stays live. */
export const connectionsAtom = remote(async () => (await connectBroker()).connections.list(), {
  label: "broker:connections",
  refreshMs: 5000,
}).pipe(Atom.keepAlive);

/** The daemon on this computer: running? claimed? */
export const localStatusAtom = remote(async () => (await connectBroker()).local.status(), {
  label: "broker:local-status",
  refreshMs: 5000,
});

export const useConnections = () => useRemote(connectionsAtom);

/** One paired connection, or undefined when it isn't paired on this device. */
export function useConnection(connectionId: string) {
  return useConnections().find((c) => c.id === connectionId);
}
