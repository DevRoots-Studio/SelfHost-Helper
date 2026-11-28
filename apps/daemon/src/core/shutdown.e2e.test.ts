import { describe, expect, it } from "vitest";
import { startTestDaemon } from "../testing/test-daemon.js";

const device = { name: "Test PC", platform: "linux" } as const;

describe("daemon shutdown", () => {
  // SIGTERM runs this graceful close. Event streams never end by themselves, so without
  // closing open connections the daemon waited for every connected app, forever.
  it("finishes while a client has the event stream open", async () => {
    const daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    const owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
    const stream = await daemon.client(owner.accessToken).events.stream();
    const pending = stream.next();
    await new Promise((r) => setTimeout(r, 200)); // let the subscription reach the daemon

    const closed = await Promise.race([
      daemon.close().then(() => "closed"),
      new Promise((r) => setTimeout(() => r("still open after 5 s"), 5000)),
    ]);
    expect(closed).toBe("closed");
    await pending.catch(() => undefined); // the client sees its stream drop
  }, 20_000);
});
