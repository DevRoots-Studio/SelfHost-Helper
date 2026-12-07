import { MessageChannel } from "node:worker_threads";
import { createORPCClient } from "@orpc/client";
import { RPCLink } from "@orpc/client/message-port";
import { RPCHandler } from "@orpc/server/message-port";
import type { BrokerClient, LiveEvent } from "@selfhost/client-sdk";
import { describe, expect, it } from "vitest";
import type { Broker } from "./broker.js";
import { createBrokerRouter } from "./router.js";

/** No v0 on this computer. */
const noV0 = {
  read: async () => ({ state: "none" as const }),
  recordApp: () => ({ ok: true as const }),
  recordGroup: () => ({ ok: true as const }),
  startTunnel: async () => ({ ok: true as const }),
  dismiss: () => ({ ok: true as const }),
};

describe("broker router over a MessagePort", () => {
  it("streams live events to the renderer and stops when it lets go", async () => {
    let closed = false;
    const fake = {
      async *events(connectionId: string, signal: AbortSignal): AsyncGenerator<LiveEvent> {
        try {
          yield { type: "stream.connected", at: 1 };
          yield {
            type: "project.changed",
            workspaceId: connectionId,
            at: 2,
            projectId: "p1",
            change: "created",
          };
          await new Promise((r) => signal.addEventListener("abort", r, { once: true }));
        } finally {
          closed = true;
        }
      },
    } as unknown as Broker;

    const { port1, port2 } = new MessageChannel();
    new RPCHandler(createBrokerRouter(fake, noV0)).upgrade(port1);
    port1.start();
    const client: BrokerClient = createORPCClient(new RPCLink({ port: port2 }));
    port2.start();

    const controller = new AbortController();
    const stream = await client.events({ connectionId: "c1" }, { signal: controller.signal });
    const seen: string[] = [];
    for await (const event of stream) {
      seen.push(event.type);
      if (seen.length === 2) break;
    }
    expect(seen).toEqual(["stream.connected", "project.changed"]);

    controller.abort();
    await expect.poll(() => closed).toBe(true);
    port1.close();
    port2.close();
  });
});
