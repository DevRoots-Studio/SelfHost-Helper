import { API_VERSION, HelloOutputSchema } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ShutdownRequests } from "../../core/shutdown-requests.js";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

describe.each(["pipe", "tcp"] as const)("system.hello (%s)", (transport) => {
  let daemon: TestDaemon;
  beforeAll(async () => {
    daemon = await startTestDaemon(transport);
  });
  afterAll(() => daemon.close());

  it("answers the compatibility handshake without signing in", async () => {
    const hello = await daemon.client().system.hello();
    expect(HelloOutputSchema.parse(hello).product).toBe("selfhost-helper");
    expect(hello.apiVersion).toEqual(API_VERSION);
    expect(hello.platform.os).toBe(process.platform);
  });
});

describe.each(["pipe", "tcp"] as const)("system.shutdown (%s)", (transport) => {
  let daemon: TestDaemon;
  beforeAll(async () => {
    daemon = await startTestDaemon(transport);
  });
  afterAll(() => daemon.close());

  it(
    transport === "pipe"
      ? "stops when asked over the local pipe, after answering"
      : "refuses callers that aren't on the local pipe",
    async () => {
      let asked = 0;
      daemon.app.get(ShutdownRequests).onRequest(() => asked++);
      if (transport === "pipe") {
        await expect(daemon.client().system.shutdown()).resolves.toEqual({ stopping: true });
        expect(asked).toBe(0); // the answer goes out first
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(asked).toBe(1);
      } else {
        await expect(daemon.client().system.shutdown()).rejects.toThrow();
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(asked).toBe(0);
      }
    },
  );
});
