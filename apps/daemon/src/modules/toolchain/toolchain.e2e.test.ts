import { ORPCError } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

describe("toolchain (end to end)", () => {
  let local: TestDaemon;
  let network: TestDaemon;

  beforeAll(async () => {
    [local, network] = await Promise.all([startTestDaemon("pipe"), startTestDaemon("tcp")]);
  }, 60_000);

  afterAll(async () => {
    await Promise.all([local?.close(), network?.close()]);
  });

  it("reports this computer's tools to its own user without sign-in", async () => {
    // Probes the real machine: only facts every CI machine shares are asserted.
    const toolchain = await local.client().toolchain.refresh();
    expect(toolchain.checkedAt).toBeGreaterThan(0);
    const ids = toolchain.capabilities.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["git", "docker", "runtime.node", "cloudflared"]));
    expect(toolchain.capabilities.find((c) => c.id === "git")).toMatchObject({
      state: "available",
      source: "system",
    });
    expect(toolchain.features.find((f) => f.id === "git")).toMatchObject({ state: "ready" });
    // The cached map comes back without checking again.
    expect((await local.client().toolchain.get()).checkedAt).toBe(toolchain.checkedAt);
  }, 60_000);

  it("requires sign-in over the network", async () => {
    expect(await codeOf(network.client().toolchain.get())).toBe("UNAUTHORIZED");
  });
});
