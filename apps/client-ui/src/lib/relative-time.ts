const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

const long = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const short = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" });

/**
 * "in 3 days", "2 hours ago", "now": the largest whole unit, rounded. In `narrow` places, as few
 * letters as the language has for it ("2h ago").
 */
export function relativeTime(ms: number, now: number = Date.now(), narrow = false): string {
  const format = narrow ? short : long;
  const diff = ms - now;
  for (const [unit, size] of UNITS) {
    if (Math.abs(diff) >= size) return format.format(Math.round(diff / size), unit);
  }
  return format.format(0, "minute");
}
