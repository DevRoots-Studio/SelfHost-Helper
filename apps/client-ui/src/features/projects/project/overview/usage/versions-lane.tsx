import type { Deployment } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import type { Point } from "../../../../../components/charts/area-chart";
import { cn } from "../../../../../lib/cn";
import { deploymentLabel } from "../../../status";
import { TRIGGER } from "../../deployment-list";
import { startsSummary, type StartResult } from "./starts";
import { bands, versionAt } from "./versions";

const BAND: Record<StartResult, string> = {
  worked: "bg-foreground/12 text-muted-foreground",
  live: "bg-success/22 text-success-foreground",
  failed: "bg-destructive text-white",
  going: "bg-primary/25 text-primary animate-pulse",
};

const what = (d: Deployment) => d.revision?.subject ?? TRIGGER[d.trigger];

/**
 * Which version ran when, under the same time axis as CPU and memory: a jump above can be matched
 * to the version it came with, and time the app was down shows as a hole.
 */
export function VersionsLane({
  connectionId,
  projectId,
  deployments,
  points,
  at,
  timeFormat,
}: {
  connectionId: string;
  projectId: string;
  deployments: readonly Deployment[];
  points: readonly Point[];
  at: number | null;
  timeFormat: Intl.DateTimeFormat;
}) {
  const t0 = points[0]?.t ?? 0;
  const t1 = points.at(-1)?.t ?? 0;
  const drawn = bands(deployments, t0, t1);
  const read = at !== null ? versionAt(deployments, at) : undefined;
  const now = read ?? deployments[0];
  return (
    <section
      aria-label="Versions"
      className="grid gap-x-8 gap-y-3 @2xl:grid-cols-[11rem_minmax(0,1fr)]"
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <h3 className="text-xs text-muted-foreground">Version</h3>
        <p className="text-2xl leading-none font-medium tabular-nums">
          {at !== null && !read ? "—" : now ? `#${now.number}` : "—"}
        </p>
        <p className="line-clamp-2 text-xs text-muted-foreground">
          {at !== null
            ? read
              ? what(read)
              : "Not running then"
            : deployments.length > 0
              ? startsSummary(deployments)
              : "Not started yet"}
        </p>
        <Link
          to="/w/$connectionId/p/$projectId/deployments"
          params={{ connectionId, projectId }}
          className="self-start rounded-sm text-xs underline decoration-foreground/30 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          All deployments
        </Link>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_3.75rem] content-start gap-x-3 gap-y-2 text-xs text-muted-foreground tabular-nums">
        <div aria-hidden="true" className="relative h-9 rounded-md bg-foreground/4">
          {drawn.map(({ deployment: d, result, from, to }) => (
            <span
              key={d.id}
              title={`#${d.number} · ${what(d)} · ${deploymentLabel(d.state).text}`}
              className={cn(
                "@container absolute inset-y-0 min-w-1 overflow-hidden rounded-md border-e border-background",
                BAND[result],
              )}
              style={{ left: `min(${from * 100}%, 100% - 4px)`, width: `${(to - from) * 100}%` }}
            >
              <span className="hidden h-full items-center gap-1.5 px-2 whitespace-nowrap @[2.5rem]:flex">
                <span className="font-medium">#{d.number}</span>
                <span className="hidden truncate @[9rem]:inline">{what(d)}</span>
              </span>
            </span>
          ))}
          {at !== null && t1 > t0 && (
            <span
              className="pointer-events-none absolute inset-y-0 w-px bg-muted-foreground/60"
              style={{ left: `${((at - t0) / (t1 - t0)) * 100}%` }}
            />
          )}
        </div>
        <div />
        <div aria-hidden="true" className="flex h-4 justify-between">
          {t1 > t0 && (
            <>
              <span>{timeFormat.format(t0)}</span>
              <span>{timeFormat.format(t1)}</span>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
