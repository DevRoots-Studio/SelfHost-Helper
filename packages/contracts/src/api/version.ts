/**
 * API version of the contracts (05-api-and-transport).
 * Minor: additive changes. Major: breaking; the daemon serves current and previous major.
 */
export const API_VERSION = { major: 1, minor: 1 } as const;

/** The first API version with `system.shutdown` (ADR-0058). */
export const SHUTDOWN_SINCE = { major: 1, minor: 1 } as const;

export function formatApiVersion(v: { major: number; minor: number } = API_VERSION): string {
  return `${v.major}.${v.minor}`;
}
