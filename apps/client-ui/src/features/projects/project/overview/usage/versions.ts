import type { Deployment } from "@selfhost/contracts";
import { startResult, type StartResult } from "./starts";

/** The stretch of a period one version ran for, as shares of it. */
export interface Band {
  deployment: Deployment;
  result: StartResult;
  from: number;
  to: number;
}

type Ran = Pick<Deployment, "startedAt" | "createdAt" | "finishedAt">;

/** Whether this deployment was running (or trying to) at `t`; one that hasn't ended still is. */
const covers = (d: Ran, t: number) =>
  (d.startedAt ?? d.createdAt) <= t && t <= (d.finishedAt ?? Infinity);

/** The bands between `t0` and `t1`, oldest first. A new version takes over from the one before. */
export function bands(deployments: readonly Deployment[], t0: number, t1: number): Band[] {
  const span = t1 - t0;
  if (span <= 0) return [];
  const share = (t: number) => Math.min(1, Math.max(0, (t - t0) / span));
  return deployments
    .filter((d) => (d.startedAt ?? d.createdAt) <= t1 && (d.finishedAt ?? Infinity) >= t0)
    .map((d) => ({
      deployment: d,
      result: startResult(d.state),
      from: share(d.startedAt ?? d.createdAt),
      to: share(d.finishedAt ?? t1),
    }))
    .sort((a, b) => a.from - b.from)
    .map((band, i, all) => ({ ...band, to: Math.min(band.to, all[i + 1]?.from ?? 1) }));
}

/** The version running at a moment, if any; the newest when one was replacing another. */
export function versionAt<D extends Ran & { number: number }>(
  deployments: readonly D[],
  t: number,
): D | undefined {
  return deployments
    .filter((d) => covers(d, t))
    .reduce<D | undefined>((best, d) => (best && best.number > d.number ? best : d), undefined);
}
