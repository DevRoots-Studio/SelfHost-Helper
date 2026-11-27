import { createORPCClient, type ClientLink } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { DaemonClient } from "../daemon/client.js";
import type { BrokerContract } from "./contract.js";

/** The broker as seen from the renderer. */
export type BrokerClient = ContractRouterClient<BrokerContract>;

/**
 * A fully typed daemon client whose calls travel through the broker (04-client): UI code writes
 * `daemon.members.list()` exactly as against a direct connection, but tokens and transports stay
 * in the main process. Daemon errors (ORPCError codes) come back unchanged.
 */
export function createBrokeredDaemonClient(
  broker: BrokerClient,
  connectionId: string,
): DaemonClient {
  const link: ClientLink<Record<never, never>> = {
    call: (path, input, options) =>
      broker.call({ connectionId, path: [...path], input }, { signal: options.signal }),
  };
  return createORPCClient(link) as DaemonClient;
}
