import { MessageChannel } from "node:worker_threads";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import { ORPCError, implement } from "@orpc/server";
import { RPCHandler } from "@orpc/server/message-port";
import { afterAll, describe, expect, it } from "vitest";
import { brokerContract } from "./contract.js";
import { createBrokeredDaemonClient, type BrokerClient } from "./daemon-client.js";

const calls: unknown[] = [];

const os = implement(brokerContract);
const router = os.router({
  connections: {
    list: os.connections.list.handler(() => []),
    remove: os.connections.remove.handler(({ input }) => input),
    rename: os.connections.rename.handler(() => {
      throw new ORPCError("NOT_IMPLEMENTED");
    }),
    join: os.connections.join.handler(() => {
      throw new ORPCError("NOT_IMPLEMENTED");
    }),
  },
  local: {
    status: os.local.status.handler(() => ({
      running: false,
      daemonVersion: null,
      ownerClaimed: null,
      connectionId: null,
      starting: false,
      canStart: false,
      canInstall: false,
      installing: false,
    })),
    start: os.local.start.handler(() => {
      throw new ORPCError("NOT_IMPLEMENTED");
    }),
    install: os.local.install.handler(() => {
      throw new ORPCError("NOT_IMPLEMENTED");
    }),
    claim: os.local.claim.handler(() => {
      throw new ORPCError("NOT_IMPLEMENTED");
    }),
    signIn: os.local.signIn.handler(() => {
      throw new ORPCError("NOT_IMPLEMENTED");
    }),
  },
  v0: {
    read: os.v0.read.handler(() => ({ state: "none" as const })),
    recordApp: os.v0.recordApp.handler(() => ({ ok: true as const })),
    recordGroup: os.v0.recordGroup.handler(() => ({ ok: true as const })),
    startTunnel: os.v0.startTunnel.handler(() => ({ ok: true as const })),
    dismiss: os.v0.dismiss.handler(() => ({ ok: true as const })),
  },
  events: os.events.handler(async function* () {}),
  call: os.call.handler(({ input }) => {
    calls.push(input);
    if (input.path.join(".") === "audit.list")
      throw new ORPCError("FORBIDDEN", { message: "nope" });
    return { echoed: input.input };
  }),
});

// A real MessagePort with the same handler/link as the Electron app, so serialization is covered.
const { port1, port2 } = new MessageChannel();
new RPCHandler(router).upgrade(port1 as never);
port1.start();
const broker = createORPCClient<BrokerClient>(new RPCLink({ port: port2 as never }));
port2.start();

describe("createBrokeredDaemonClient", () => {
  const daemon = createBrokeredDaemonClient(broker, "conn-1");

  it("forwards the procedure path and input to the broker", async () => {
    const result = await daemon.members.setRoles({ userId: "u1", roleIds: ["r1"] });
    expect(result).toEqual({ echoed: { userId: "u1", roleIds: ["r1"] } });
    expect(calls.at(-1)).toEqual({
      connectionId: "conn-1",
      path: ["members", "setRoles"],
      input: { userId: "u1", roleIds: ["r1"] },
    });
  });

  it("forwards procedures without input", async () => {
    await daemon.auth.whoami();
    expect(calls.at(-1)).toEqual({ connectionId: "conn-1", path: ["auth", "whoami"] });
  });

  it("passes daemon errors through unchanged", async () => {
    await expect(daemon.audit.list({})).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "nope",
    });
  });
});

afterAll(() => {
  port1.close();
});
