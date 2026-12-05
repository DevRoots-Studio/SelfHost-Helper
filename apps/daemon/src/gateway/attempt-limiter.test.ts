import { ORPCError } from "@orpc/server";
import type { Access } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { accessGate, type GatewayContext } from "./access.js";
import { AttemptLimiter } from "./attempt-limiter.js";

describe("AttemptLimiter", () => {
  let now = 0;
  const limiter = () =>
    new AttemptLimiter({ maxFailures: 3, windowMs: 60_000, maxAddresses: 2, now: () => now });

  it("turns an address away after too many failures, until the window has passed", () => {
    now = 0;
    const l = limiter();
    l.fail("a");
    l.fail("a");
    expect(l.retryAfter("a")).toBeUndefined();
    now = 10_000;
    l.fail("a");
    expect(l.retryAfter("a")).toBe(50); // the first failure leaves the window at 60 s
    expect(l.retryAfter("b")).toBeUndefined();
    now = 60_001;
    expect(l.retryAfter("a")).toBeUndefined();
  });

  it("remembers a bounded number of addresses", () => {
    now = 0;
    const l = limiter();
    for (const address of ["a", "b", "c"]) for (let i = 0; i < 3; i++) l.fail(address);
    expect(l.retryAfter("a")).toBeUndefined(); // forgotten: the oldest went first
    expect(l.retryAfter("b")).toBeDefined();
    expect(l.retryAfter("c")).toBeDefined();
  });
});

describe("accessGate with a limiter", () => {
  const auth = {
    authenticate: () => undefined,
    permissionsOf: async () => ({ isOwner: false, permissions: 0n }),
  };
  const guessable: Access = { kind: "public", guessable: true };

  async function call(
    gate: ReturnType<typeof accessGate>,
    access: Access,
    context: GatewayContext,
    outcome: () => unknown,
  ): Promise<string> {
    try {
      await gate({
        context,
        procedure: { "~orpc": { meta: { access } } },
        next: async () => outcome(),
      } as never);
      return "OK";
    } catch (error) {
      if (error instanceof ORPCError) return error.code;
      throw error;
    }
  }
  const wrong = () => {
    throw new ORPCError("UNAUTHORIZED", { message: "Invalid code" });
  };
  const net = (address: string): GatewayContext => ({
    transport: "network",
    authorization: undefined,
    address,
  });

  it("slows down wrong codes per address, and only for guessable procedures over the network", async () => {
    const gate = accessGate(auth, new AttemptLimiter({ maxFailures: 2, windowMs: 60_000 }));
    expect(await call(gate, guessable, net("1.2.3.4"), wrong)).toBe("UNAUTHORIZED");
    expect(await call(gate, guessable, net("1.2.3.4"), wrong)).toBe("UNAUTHORIZED");
    // Turned away, even with the right code now.
    expect(await call(gate, guessable, net("1.2.3.4"), () => "ok")).toBe("TOO_MANY_REQUESTS");
    // Others aren't affected, nor are other procedures, nor the local pipe.
    expect(await call(gate, guessable, net("5.6.7.8"), () => "ok")).toBe("OK");
    expect(await call(gate, { kind: "public" }, net("1.2.3.4"), () => "ok")).toBe("OK");
    const local: GatewayContext = { transport: "local", authorization: undefined };
    for (let i = 0; i < 3; i++)
      expect(await call(gate, guessable, local, wrong)).toBe("UNAUTHORIZED");
  });

  it("doesn't count failures that aren't a wrong code", async () => {
    const gate = accessGate(auth, new AttemptLimiter({ maxFailures: 1, windowMs: 60_000 }));
    const broken = () => {
      throw new ORPCError("INTERNAL_SERVER_ERROR");
    };
    expect(await call(gate, guessable, net("1.2.3.4"), broken)).toBe("INTERNAL_SERVER_ERROR");
    expect(await call(gate, guessable, net("1.2.3.4"), () => "ok")).toBe("OK");
  });
});
