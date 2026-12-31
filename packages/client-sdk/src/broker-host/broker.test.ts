import { ORPCError } from "@orpc/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LiveEvent } from "../broker/contract.js";
import type { DaemonClient } from "../daemon/client.js";
import { Broker } from "./broker.js";
import type { ConnectionStore, SavedConnection } from "./connection-store.js";

const remote: SavedConnection = {
  id: "c1",
  label: "Home server",
  kind: "remote",
  endpoint: "https://api.example.com/api",
  workspaceId: "w",
  userId: "u",
  deviceId: "d",
  customLabel: true,
};

/** Connections kept in memory. */
function memoryStore(connections: SavedConnection[]): ConnectionStore {
  const tokens = new Map(connections.map((c) => [c.id, "shr_0"]));
  return {
    load: async () => {},
    list: () => connections,
    refreshToken: (id) => tokens.get(id),
    save: async (connection, token) => {
      connections.push(connection);
      tokens.set(connection.id, token);
    },
    rotate: async (id, token) => void tokens.set(id, token),
    update: async () => {},
    remove: async (id) => {
      connections = connections.filter((c) => c.id !== id);
      tokens.delete(id);
    },
  };
}

const session = {
  workspaceId: "w",
  userId: "u",
  deviceId: "d",
  accessToken: "sha_1",
  accessTokenExpiresAt: Date.now() + 600_000,
  refreshToken: "shr_1",
  refreshTokenExpiresAt: 0,
};

/** An engine whose event stream stays silent until its request is dropped. */
function quietEngine() {
  const opened: AbortSignal[] = [];
  const state = { reachable: true, drop: () => {} };
  const client = {
    auth: { refresh: async () => session },
    events: {
      stream: async (_input: undefined, { signal }: { signal: AbortSignal }) => {
        if (!state.reachable) throw Object.assign(new Error("no route"), { code: "ENETUNREACH" });
        opened.push(signal);
        // Quiet until it's dropped.
        const next = () =>
          new Promise<IteratorResult<LiveEvent>>((_, reject) => {
            state.drop = () => reject(Object.assign(new Error("reset"), { code: "ECONNRESET" }));
            signal.addEventListener("abort", () => reject(new Error("dropped")), { once: true });
          });
        return { [Symbol.asyncIterator]: () => ({ next }) };
      },
    },
  } as unknown as DaemonClient;
  return { opened, state, client };
}

afterEach(() => vi.useRealTimers());

describe("Broker on a device without an engine (ADR-0061)", () => {
  const broker = new Broker({
    vault: memoryStore([]),
    createClient: () => {
      throw new Error("nothing to connect to");
    },
    deviceInfo: { name: "Phone", platform: "android" },
  });

  it("reports no local engine, and none it could start or install", async () => {
    expect(await broker.localStatus()).toEqual({
      running: false,
      daemonVersion: null,
      ownerClaimed: null,
      connectionId: null,
      starting: false,
      canStart: false,
      canInstall: false,
      installing: false,
    });
    expect(await broker.localRunning()).toBe(false);
  });

  it("refuses to become a local owner", async () => {
    await expect(broker.claimLocal({ displayName: "Sam" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    await expect(broker.signInLocalOwner({})).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });
});

describe("Broker.join, when it fails", () => {
  const link = "https://join.example.com/join?code=ABCD-EFGH-IJKL&address=api.example.com";
  const joining = (error: unknown) =>
    new Broker({
      vault: memoryStore([]),
      createClient: () =>
        ({ invites: { redeem: () => Promise.reject(error) } }) as unknown as DaemonClient,
      deviceInfo: { name: "Phone", platform: "android" },
    }).join({ link, displayName: "Sam" });
  const coded = (code: string) => Object.assign(new Error("failed"), { code });

  it.each([
    ["ECONNREFUSED", coded("ECONNREFUSED")],
    ["a stopped tunnel", new ORPCError("MALFORMED_ORPC_ERROR_RESPONSE", { status: 530 })],
    ["a tunnel without its engine", new ORPCError("BAD_GATEWAY", { status: 502 })],
  ])("says the address can't be reached: %s", async (_, error) => {
    await expect(joining(error)).rejects.toMatchObject({
      code: "ENGINE_UNREACHABLE",
      message: expect.stringContaining("Couldn't reach"),
    });
  });

  it.each(["CERT_INVALID", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"])(
    "says the certificate isn't trusted: %s",
    async (code) => {
      await expect(joining(coded(code))).rejects.toMatchObject({
        message: expect.stringContaining("doesn't trust the certificate"),
      });
    },
  );

  it("says what to allow when Android keeps the app off the local network", async () => {
    await expect(joining(coded("LOCAL_NETWORK_DENIED"))).rejects.toMatchObject({
      code: "LOCAL_NETWORK_DENIED",
      message: expect.stringContaining("Nearby devices"),
    });
  });

  it("passes on the engine's own answer", async () => {
    const refused = new ORPCError("NOT_FOUND", { message: "This invite was already used" });
    await expect(joining(refused)).rejects.toBe(refused);
  });
});

describe("Broker.wake", () => {
  const setUp = async () => {
    const engine = quietEngine();
    const broker = new Broker({
      vault: memoryStore([remote]),
      createClient: () => engine.client,
      deviceInfo: { name: "Phone", platform: "android" },
    });
    await broker.init();
    const ending = new AbortController();
    return { engine, broker, ending, events: broker.events("c1", ending.signal) };
  };

  it("replaces a stream that may have died while the device slept", async () => {
    const { engine, broker, ending, events } = await setUp();
    expect((await events.next()).value).toMatchObject({ type: "stream.connected" });
    const next = events.next();
    broker.wake();
    expect((await next).value).toMatchObject({ type: "stream.connected" });
    expect(engine.opened.map((s) => s.aborted)).toEqual([true, false]);
    const last = events.next();
    ending.abort();
    expect((await last).done).toBe(true);
    expect(engine.opened.every((s) => s.aborted)).toBe(true);
  });

  it("reopens a stream that broke before it says the engine is away", async () => {
    vi.useFakeTimers();
    const { engine, broker, ending, events } = await setUp();
    await events.next();
    const next = events.next();
    await vi.advanceTimersByTimeAsync(0);
    engine.state.drop();
    await vi.advanceTimersByTimeAsync(100);
    expect(broker.list()[0]!.state).toBe("connected");
    await vi.advanceTimersByTimeAsync(200);
    expect((await next).value).toMatchObject({ type: "stream.connected" });
    engine.state.reachable = false;
    void events.next();
    await vi.advanceTimersByTimeAsync(0);
    engine.state.drop();
    await vi.advanceTimersByTimeAsync(300);
    expect(broker.list()[0]!.state).toBe("unreachable");
    ending.abort();
  });

  it("tries again at once instead of waiting out a long back-off", async () => {
    vi.useFakeTimers();
    const { engine, broker, ending, events } = await setUp();
    engine.state.reachable = false;
    const next = events.next();
    await vi.advanceTimersByTimeAsync(40_000); // waiting longer and longer
    expect(broker.list()[0]!.state).toBe("unreachable");
    engine.state.reachable = true;
    broker.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect((await next).value).toMatchObject({ type: "stream.connected" });
    expect(broker.list()[0]!.state).toBe("connected");
    ending.abort();
  });
});
