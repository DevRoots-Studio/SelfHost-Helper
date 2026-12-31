import { implement } from "@orpc/server";
import { brokerContract, type V0Data } from "../broker/contract.js";
import type { Broker } from "./broker.js";

type Ok = { ok: true };

/** The importer of v0's apps on this computer (ADR-0017); only the desktop app has one. */
export interface V0Importer {
  read(): Promise<V0Data>;
  recordApp(input: { uuid: string; connectionId: string; projectId: string }): Ok;
  recordGroup(input: { id: string; connectionId: string; categoryId: string }): Ok;
  startTunnel(input: { uuid: string; connectionId: string; serviceId: string }): Promise<Ok>;
  dismiss(): Ok;
}

/** For devices v0 never ran on. */
const NO_V0: V0Importer = {
  read: () => Promise.resolve({ state: "none" }),
  recordApp: () => ({ ok: true }),
  recordGroup: () => ({ ok: true }),
  startTunnel: () => Promise.resolve({ ok: true }),
  dismiss: () => ({ ok: true }),
};

/** Serves the broker contract to the page over its MessagePort (04-client). */
export function createBrokerRouter(broker: Broker, v0: V0Importer = NO_V0) {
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
