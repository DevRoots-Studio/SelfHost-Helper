import { API_VERSION, HelloOutputSchema } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
