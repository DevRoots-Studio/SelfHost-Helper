import { implement } from "@orpc/server";
import { brokerContract } from "@selfhost/client-sdk";
import type { Broker } from "./broker.js";

/** Serves the broker contract to the renderer over its MessagePort (04-client). */
export function createBrokerRouter(broker: Broker) {
  const os = implement(brokerContract);
  return os.router({
    connections: {
      list: os.connections.list.handler(() => broker.list()),
      remove: os.connections.remove.handler(({ input }) => broker.remove(input.id)),
      rename: os.connections.rename.handler(({ input }) => broker.rename(input.id, input.label)),
      join: os.connections.join.handler(({ input }) => broker.join(input)),
    },
    local: {
      status: os.local.status.handler(() => broker.localStatus()),
      start: os.local.start.handler(() => broker.startLocal()),
      claim: os.local.claim.handler(({ input }) => broker.claimLocal(input)),
      signIn: os.local.signIn.handler(({ input }) => broker.signInLocalOwner(input)),
    },
    events: os.events.handler(({ input, signal }) =>
      broker.events(input.connectionId, signal ?? new AbortController().signal),
    ),
    call: os.call.handler(({ input }) => broker.call(input.connectionId, input.path, input.input)),
  });
}
