import { describe, expect, it } from "vitest";
import { backoffMs, decideOnExit } from "./restart-policy.js";

const base = { stopRequested: false, failureTimes: [], consecutiveFailures: 0, now: 100_000 };

describe("restart policy", () => {
  it("backs off exponentially up to 30s", () => {
    expect([1, 2, 3, 4, 5, 6, 10].map(backoffMs)).toEqual([
      1000, 2000, 4000, 8000, 16000, 30000, 30000,
    ]);
  });

  it("never restarts a process the daemon stopped", () => {
    expect(decideOnExit({ ...base, policy: "always", exitCode: 1, stopRequested: true })).toEqual({
      action: "settle",
      state: "exited",
    });
  });

  it("settles according to the policy", () => {
    expect(decideOnExit({ ...base, policy: "never", exitCode: 0 })).toEqual({
      action: "settle",
      state: "exited",
    });
    expect(decideOnExit({ ...base, policy: "never", exitCode: 2 })).toEqual({
      action: "settle",
      state: "crashed",
    });
    expect(decideOnExit({ ...base, policy: "on-failure", exitCode: 0 })).toEqual({
      action: "settle",
      state: "exited",
    });
  });

  it("restarts failures with backoff, and clean exits under `always`", () => {
    expect(
      decideOnExit({
        ...base,
        policy: "on-failure",
        exitCode: 1,
        failureTimes: [100_000],
        consecutiveFailures: 3,
      }),
    ).toEqual({ action: "restart", delayMs: 4000 });
    expect(decideOnExit({ ...base, policy: "always", exitCode: 0 })).toEqual({
      action: "restart",
      delayMs: 1000,
    });
  });

  it("gives up on a crash loop (5 failures in a minute)", () => {
    const loop = [60_000, 70_000, 80_000, 90_000, 100_000];
    expect(
      decideOnExit({
        ...base,
        policy: "always",
        exitCode: 1,
        failureTimes: loop,
        consecutiveFailures: 5,
      }),
    ).toEqual({ action: "settle", state: "crashed" });
    // The same count spread over more than a minute keeps restarting.
    expect(
      decideOnExit({
        ...base,
        policy: "always",
        exitCode: 1,
        failureTimes: [10_000, ...loop.slice(1)],
        consecutiveFailures: 5,
      }).action,
    ).toBe("restart");
  });
});
