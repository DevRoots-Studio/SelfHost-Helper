/** How close to the bottom (px) still counts as "at the bottom". */
export const FOLLOW_THRESHOLD = 32;

export interface ScrollMetrics {
  top: number;
  height: number;
  client: number;
}

export function atBottom(m: ScrollMetrics): boolean {
  return m.height - m.top - m.client < FOLLOW_THRESHOLD;
}

/**
 * Whether a scroll box should keep following new output after a scroll event. Reaching the bottom
 * always follows. Leaving it only stops following when the user moved up on their own: scrollTop
 * went down while the content size stayed the same. Content growing or shrinking (lines laid out
 * late, the log trimmed at the top) moves us off the bottom without the user doing anything.
 */
export function shouldFollow(
  prev: ScrollMetrics,
  next: ScrollMetrics,
  following: boolean,
): boolean {
  if (atBottom(next)) return true;
  if (!following) return false;
  return !(next.height === prev.height && next.top < prev.top);
}
