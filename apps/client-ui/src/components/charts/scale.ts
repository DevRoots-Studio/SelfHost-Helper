const minutes = new Intl.NumberFormat(undefined, {
  style: "unit",
  unit: "minute",
  unitDisplay: "long",
});

/** "over the last minute", "over the last 5 minutes" (D2: wording from Intl, not `${n} minutes`). */
export function overTheLast(ms: number): string {
  const n = Math.max(1, Math.round(ms / 60000));
  return n === 1 ? "over the last minute" : `over the last ${minutes.format(n)}`;
}

/** Round a maximum up to a tidy axis top (1, 2, 2.5, 5 × 10ⁿ). */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * exp;
}

/** Like `niceMax`, but in 1024 steps so byte axes read 256 MB, 512 MB, 1 GB. */
export function niceBytesMax(bytes: number): number {
  let unit = 1;
  while (bytes / unit >= 1024) unit *= 1024;
  return niceMax(bytes / unit) * unit;
}

/**
 * `points` split into unbroken runs: samples further apart
 * than `gap` have a time between them when nothing was recorded, so no line crosses it.
 */
export function runs<P extends { t: number }>(points: readonly P[], gap: number): P[][] {
  const out: P[][] = [];
  for (const point of points) {
    const run = out.at(-1);
    if (run && point.t - run.at(-1)!.t <= gap) run.push(point);
    else out.push([point]);
  }
  return out;
}
