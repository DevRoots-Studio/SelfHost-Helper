/**
 * API version of the contracts (05-api-and-transport).
 * Minor: additive changes. Major: breaking; the daemon serves current and previous major.
 */
export const API_VERSION = { major: 1, minor: 0 } as const;

export function formatApiVersion(v: { major: number; minor: number } = API_VERSION): string {
  return `${v.major}.${v.minor}`;
}
