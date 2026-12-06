/** While a webhook has delivered within this long, polling slows down (ADR-0034). */
export const WEBHOOK_ACTIVE_MS = 7 * 24 * 3600_000;
/** How often a service with an active webhook is still polled, as a safety net. */
export const WEBHOOK_SAFETY_POLL_MINUTES = 60;

/** How often to poll: the service's interval, or at most hourly while its webhook works. */
export function pollMinutes(
  intervalMinutes: number,
  webhookLastAt: number | null,
  now: number,
): number {
  const active = webhookLastAt !== null && now - webhookLastAt < WEBHOOK_ACTIVE_MS;
  return active ? Math.max(intervalMinutes, WEBHOOK_SAFETY_POLL_MINUTES) : intervalMinutes;
}
