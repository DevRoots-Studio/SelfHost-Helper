/**
 * What the engine does when an app crashes, as in the supervisor's restart policy
 * (apps/supervisor/src/processes/restart-policy.ts).
 */
const WINDOW_MS = 60_000;
const GIVE_UP_AFTER = 5;

/** Seconds until the restart, or null when it has crashed so often that the engine stops trying. */
export function restartDelay(crashes: readonly number[], now: number): number | null {
  const recent = crashes.filter((at) => now - at < WINDOW_MS).length;
  return recent >= GIVE_UP_AFTER ? null : 2 ** Math.max(0, recent - 1);
}
