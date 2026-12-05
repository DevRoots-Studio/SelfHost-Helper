/**
 * Timing for push-to-deploy polling (ADR-0034): the interval with jitter, so many services don't
 * ask their remotes at the same instant, and exponential backoff while checks keep failing.
 */

/** Jitter: up to this share of the interval, either way. */
export const GIT_WATCH_JITTER = 0.1;
/** Backoff stops growing here (or at the interval, when that's longer). */
export const GIT_WATCH_MAX_BACKOFF_MS = 60 * 60_000;

/**
 * How long to wait before the next check, in ms. `failures` is the number of failed checks in a
 * row; `random` returns a number in [0, 1).
 */
export function nextCheckDelay(
  intervalMinutes: number,
  failures: number,
  random: () => number = Math.random,
): number {
  const base = intervalMinutes * 60_000;
  const cap = Math.max(base, GIT_WATCH_MAX_BACKOFF_MS);
  const wait = failures > 0 ? Math.min(cap, base * 2 ** Math.min(failures, 20)) : base;
  const jitter = 1 + (random() * 2 - 1) * GIT_WATCH_JITTER;
  return Math.round(wait * jitter);
}

/**
 * Where an upstream like "origin/main" points: the remote and the branch on it. Remote names
 * can't contain "/", so the first part is the remote.
 */
export function splitUpstream(upstream: string): { remote: string; branch: string } | null {
  const slash = upstream.indexOf("/");
  if (slash <= 0 || slash === upstream.length - 1) return null;
  return { remote: upstream.slice(0, slash), branch: upstream.slice(slash + 1) };
}
