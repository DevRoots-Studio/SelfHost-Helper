import type { ProcessSpec } from "@selfhost/supervisor-protocol";

/** Backoff after the Nth consecutive failure: 1s, 2s, 4s … capped at 30s. */
export function backoffMs(consecutiveFailures: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.max(0, consecutiveFailures - 1));
}

/** A process that ran at least this long counts as healthy: its failure streak resets. */
export const STABLE_AFTER_MS = 30_000;

/** This many failures inside the window is a crash loop: stop restarting (08-execution). */
export const CRASH_LOOP = { failures: 5, windowMs: 60_000 };

export type ExitDecision =
  { action: "restart"; delayMs: number } | { action: "settle"; state: "exited" | "crashed" };

/**
 * What to do when a process exits. Pure so the rules are testable without spawning anything.
 * `failureTimes` are the timestamps of recent failures, including this one if it failed.
 */
export function decideOnExit(input: {
  policy: ProcessSpec["restartPolicy"];
  exitCode: number | null;
  stopRequested: boolean;
  failureTimes: readonly number[];
  consecutiveFailures: number;
  now: number;
}): ExitDecision {
  const failed = input.exitCode !== 0;
  if (input.stopRequested) return { action: "settle", state: "exited" };
  if (input.policy === "never" || (input.policy === "on-failure" && !failed)) {
    return { action: "settle", state: failed ? "crashed" : "exited" };
  }
  if (failed) {
    const recent = input.failureTimes.filter((t) => input.now - t < CRASH_LOOP.windowMs);
    if (recent.length >= CRASH_LOOP.failures) return { action: "settle", state: "crashed" };
  }
  return { action: "restart", delayMs: failed ? backoffMs(input.consecutiveFailures) : 1000 };
}
