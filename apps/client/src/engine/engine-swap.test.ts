import type { HelloOutput } from "@selfhost/contracts";
import { describe, expect, it, vi } from "vitest";
import { compareVersions, swapOlderEngine, type SwapDeps } from "./engine-swap.js";

const hello = (daemonVersion: string, minor = 1): HelloOutput => ({
  product: "selfhost-helper",
  daemonVersion,
  apiVersion: { major: 1, minor },
  minApiMajor: 1,
  platform: { os: "linux", arch: "x64" },
  capabilities: [],
});

function deps(running: string, over: Partial<SwapDeps> = {}) {
  let up = true;
  const calls: string[] = [];
  const d: SwapDeps = {
    appVersion: "1.2.0",
    hello: async () => hello(running),
    shutdown: vi.fn(async () => {
      calls.push("shutdown");
      setTimeout(() => (up = false), 5);
    }),
    running: async () => up,
    start: vi.fn(async () => {
      calls.push("start");
      up = true;
    }),
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 2))),
    ...over,
  };
  return { d, calls };
}

describe("swapOlderEngine", () => {
  it("stops an older engine, waits for it to go, then starts this app's", async () => {
    const { d, calls } = deps("1.1.3");
    await expect(swapOlderEngine(d)).resolves.toEqual({ swapped: true, from: "1.1.3" });
    expect(calls).toEqual(["shutdown", "start"]);
  });

  it("leaves the same or a newer engine alone", async () => {
    for (const [version, reason] of [
      ["1.2.0", "current"],
      ["1.3.0", "newer"],
    ] as const) {
      const { d, calls } = deps(version);
      await expect(swapOlderEngine(d)).resolves.toEqual({ swapped: false, reason });
      expect(calls).toEqual([]);
    }
  });

  it("doesn't ask an engine from before system.shutdown", async () => {
    const { d, calls } = deps("1.0.0", { hello: async () => hello("1.0.0", 0) });
    await expect(swapOlderEngine(d)).resolves.toEqual({
      swapped: false,
      reason: "too-old-to-ask",
    });
    expect(calls).toEqual([]);
  });

  it("gives up, without starting a second engine, when the old one doesn't stop", async () => {
    const { d, calls } = deps("1.1.0", {
      shutdown: async () => {},
      timeoutMs: 20,
    });
    await expect(swapOlderEngine(d)).rejects.toThrow(/didn't stop.*Restart your computer/);
    expect(calls).toEqual([]);
  });
});

it("orders versions, pre-releases before their release", () => {
  const sorted = [
    "1.0.0",
    "0.9.10",
    "1.0.0-beta.2",
    "1.0.0-beta.10",
    "1.0.0-alpha",
    "0.0.0-pr.12",
    "1.0.1",
    "1.0.0-beta",
  ].sort(compareVersions);
  expect(sorted).toEqual([
    "0.0.0-pr.12",
    "0.9.10",
    "1.0.0-alpha",
    "1.0.0-beta",
    "1.0.0-beta.2",
    "1.0.0-beta.10",
    "1.0.0",
    "1.0.1",
  ]);
});
