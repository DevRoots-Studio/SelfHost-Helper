import { implement } from "@orpc/server";
import { brokerContract } from "@selfhost/client-sdk";
import type { V0Bridge } from "../v0/v0-bridge.js";
import type { Broker } from "./broker.js";

/** Serves the broker contract to the renderer over its MessagePort (04-client). */
export function createBrokerRouter(
  broker: Broker,
  v0: Pick<V0Bridge, "read" | "recordApp" | "recordGroup" | "startTunnel" | "dismiss">,
) {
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
      install: os.local.install.handler(() => broker.installLocal()),
      claim: os.local.claim.handler(({ input }) => broker.claimLocal(input)),
      signIn: os.local.signIn.handler(({ input }) => broker.signInLocalOwner(input)),
    },
    v0: {
      read: os.v0.read.handler(() => v0.read()),
      recordApp: os.v0.recordApp.handler(({ input }) => v0.recordApp(input)),
      recordGroup: os.v0.recordGroup.handler(({ input }) => v0.recordGroup(input)),
      startTunnel: os.v0.startTunnel.handler(({ input }) => v0.startTunnel(input)),
      dismiss: os.v0.dismiss.handler(() => v0.dismiss()),
    },
    events: os.events.handler(({ input, signal }) =>
      broker.events(input.connectionId, signal ?? new AbortController().signal),
    ),
    call: os.call.handler(({ input }) => broker.call(input.connectionId, input.path, input.input)),
  });
}
