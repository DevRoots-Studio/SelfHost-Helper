import type { Deployment, Service } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon } from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { Button, Panel, Skeleton } from "../../../../components/ui";
import { cn } from "../../../../lib/cn";
import { relativeTime } from "../../../../lib/relative-time";
import { useRemote } from "../../../../lib/state/remote";
import { deploymentsAtom, isDeploying, statsAtom } from "../../atoms";
import { deploymentLabel } from "../../status";
import { TRIGGER } from "../deployment-list";
import { startsSummary, startResult, type StartResult } from "./starts";
import { PANEL } from "./layout";
import { Measure, Uptime } from "./measure";

/** The version that's running (or was last), how steady it is, and how recent starts went. */
export function RunningNow({
  connectionId,
  projectId,
  service,
  showStats,
}: {
  connectionId: string;
  projectId: string;
  service: Service;
  showStats: boolean;
}) {
  const latest = service.latestDeployment;
  return (
    <Panel
      className={PANEL}
      title={
        isDeploying(latest)
          ? "Starting now"
          : service.status === "running"
            ? "Running now"
            : "Last start"
      }
      actions={
        <Button
          variant="ghost"
          size="sm"
          render={
            <Link
              to="/w/$connectionId/p/$projectId/deployments"
              params={{ connectionId, projectId }}
            />
          }
        >
          All deployments
          <ArrowRightIcon />
        </Button>
      }
      bodyClassName="flex flex-col gap-4 pt-3.5"
    >
      {latest ? (
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="truncate text-sm" title={latest.revision?.subject}>
            <span className="font-medium tabular-nums">#{latest.number}</span>{" "}
            {latest.revision ? latest.revision.subject : TRIGGER[latest.trigger]}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {latest.revision && (
              <>
                <span className="font-mono">{latest.revision.commit.slice(0, 7)}</span>
                {" · "}
              </>
            )}
            {isDeploying(latest)
              ? deploymentLabel(latest.state).text
              : `Started ${relativeTime(latest.startedAt ?? latest.createdAt)}`}
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">This app hasn't been started yet.</p>
      )}
      {showStats && (
        <Suspense fallback={<Skeleton className="h-10" />}>
          <Steadiness connectionId={connectionId} service={service} />
        </Suspense>
      )}
      <Suspense fallback={<Skeleton className="h-9" />}>
        <RecentStarts connectionId={connectionId} serviceId={service.id} />
      </Suspense>
    </Panel>
  );
}

function Steadiness({ connectionId, service }: { connectionId: string; service: Service }) {
  const stats = useRemote(statsAtom(`${connectionId}:${service.id}`));
  // S1: the status decides what a live value may say; the stats poll can lag behind it.
  const live = service.status === "running";
  return (
    <dl className="flex flex-wrap gap-x-10 gap-y-3">
      <Fact label="Up for">
        {live && stats.startedAt ? <Uptime since={stats.startedAt} /> : "—"}
      </Fact>
      <Fact label="Restarts after crashing" warn={stats.restarts > 0}>
        {stats.restarts}
      </Fact>
      <Fact label="Processes">
        {live && stats.running ? <Measure text={String(stats.processes)} /> : "—"}
      </Fact>
    </dl>
  );
}

function Fact({ label, warn, children }: { label: string; warn?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "text-2xl leading-none font-medium tabular-nums",
          warn && "text-warning-foreground",
        )}
      >
        {children}
      </dd>
    </div>
  );
}

const BAR: Record<StartResult, string> = {
  worked: "bg-success/45",
  live: "bg-success",
  failed: "bg-destructive",
  going: "bg-primary animate-pulse",
};

const SLOTS = 20;

/** One bar per recent start, oldest first: a run of failures shows without reading a list. */
function RecentStarts({ connectionId, serviceId }: { connectionId: string; serviceId: string }) {
  const newest = useRemote(deploymentsAtom(`${connectionId}:${serviceId}`));
  if (newest.length === 0) return null;
  const starts = newest.slice(0, SLOTS).reverse();
  return (
    <div className="flex flex-col gap-1.5">
      <div aria-hidden="true" className="flex h-7 gap-1">
        {Array.from({ length: SLOTS - starts.length }, (_, i) => (
          <span key={i} className="flex-1 rounded-[3px] bg-foreground/6" />
        ))}
        {starts.map((d) => (
          <span
            key={d.id}
            title={barTitle(d)}
            className={cn("flex-1 rounded-[3px]", BAR[startResult(d.state)])}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{startsSummary(starts)}</p>
    </div>
  );
}

const barTitle = (d: Deployment) =>
  `#${d.number} · ${deploymentLabel(d.state).text} · ${relativeTime(d.createdAt)}`;
