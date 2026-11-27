import { ORPCError, createRouterClient, implement } from "@orpc/server";
import { describe, expect, it } from "vitest";
import { brokerContract } from "./contract.js";
import { createBrokeredDaemonClient } from "./daemon-client.js";

const calls: unknown[] = [];

const os = implement(brokerContract);
const broker = createRouterClient(
  os.router({
    connections: {
      list: os.connections.list.handler(() => []),
      remove: os.connections.remove.handler(({ input }) => input),
    },
    local: {
      status: os.local.status.handler(() => ({
        running: false,
        daemonVersion: null,
        ownerClaimed: null,
        connectionId: null,
      })),
      claim: os.local.claim.handler(() => {
        throw new ORPCError("NOT_IMPLEMENTED");
      }),
    },
    call: os.call.handler(({ input }) => {
      calls.push(input);
      if (input.path.join(".") === "audit.list")
        throw new ORPCError("FORBIDDEN", { message: "nope" });
      return { echoed: input.input };
    }),
  }),
);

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

  it("passes daemon errors through unchanged", async () => {
    await expect(daemon.audit.list({})).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "nope",
    });
  });
});
