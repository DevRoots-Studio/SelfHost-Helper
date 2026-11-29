/**
 * Which workspaces have their live event stream open in this window. While one does, changes
 * arrive as events, so its idle polls slow right down; they only catch what has no event.
 */
const live = new Set<string>();

/** Idle poll interval while events are flowing. */
export const LIVE_IDLE_MS = 30_000;

export function setLive(connectionId: string, on: boolean): void {
  if (on) live.add(connectionId);
  else live.delete(connectionId);
}

export function isLive(connectionId: string): boolean {
  return live.has(connectionId);
}

/** `ms` normally; much slower while the workspace's events are flowing. */
export function idlePoll(connectionId: string, ms: number): number {
  return isLive(connectionId) ? Math.max(ms, LIVE_IDLE_MS) : ms;
}
