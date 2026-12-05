import net from "node:net";
import { describe, expect, it } from "vitest";
import { startTimeoutOf, waitUntilReady } from "./health.js";

describe("startTimeoutOf", () => {
  it("uses the plan's own time to start, else the default", () => {
    expect(startTimeoutOf({ startTimeoutSeconds: 300 }, 60_000)).toBe(300_000);
    expect(startTimeoutOf({}, 60_000)).toBe(60_000);
  });
});

describe("waitUntilReady", () => {
  const signal = new AbortController().signal;

  it("is ready once anything answers on the port: plain TCP, not only HTTP", async () => {
    const server = net.createServer((s) => s.end());
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as net.AddressInfo).port;
    try {
      const outcome = await waitUntilReady({
        port,
        isAlive: async () => true,
        timeoutMs: 2000,
        signal,
      });
      expect(outcome).toBe("ready");
    } finally {
      server.close();
    }
  });

  it("times out when nothing answers, and says when the app exited", async () => {
    expect(
      await waitUntilReady({
        port: 1,
        isAlive: async () => true,
        timeoutMs: 300,
        signal,
        pollMs: 50,
      }),
    ).toBe("timeout");
    expect(
      await waitUntilReady({
        port: 1,
        isAlive: async () => false,
        timeoutMs: 300,
        signal,
        pollMs: 50,
      }),
    ).toBe("exited");
  });
});
