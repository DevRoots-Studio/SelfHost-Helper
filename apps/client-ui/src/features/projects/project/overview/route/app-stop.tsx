import type { Project, Service } from "@selfhost/contracts";
import { Suspense } from "react";
import { count } from "../../../../../lib/count";
import { relativeTime } from "../../../../../lib/relative-time";
import { useRemote } from "../../../../../lib/state/remote";
import { AppIcon } from "../../../app-icon";
import { isDeploying, statsAtom } from "../../../atoms";
import { serviceStatus } from "../../../status";
import { TRIGGER } from "../../deployment-list";
import { Uptime } from "../measure";
import { appLink } from "./link-state";
import { Stop } from "./stop";

/** The end of the route: the app itself, how long it's been up and which version it is. */
export function AppStop({
  connectionId,
  project,
  service,
  showStats,
}: {
  connectionId: string;
  project: Project;
  service: Service;
  showStats: boolean;
}) {
  const status = serviceStatus(service);
  const latest = service.latestDeployment;
  const said = <p className="text-3xl leading-9 font-medium">{status.text}</p>;
  return (
    <Stop icon={<AppIcon project={project} />} label={project.name} state={appLink(status.tone)}>
      {showStats && service.status === "running" ? (
        <Suspense fallback={said}>
          <Running connectionId={connectionId} service={service} />
        </Suspense>
      ) : (
        said
      )}
      {latest && (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">#{latest.number}</span>{" "}
          {latest.revision ? (
            <>
              {latest.revision.subject}{" "}
              <span className="font-mono">{latest.revision.commit.slice(0, 7)}</span>
            </>
          ) : (
            TRIGGER[latest.trigger]
          )}
          {!isDeploying(latest) && `, ${relativeTime(latest.startedAt ?? latest.createdAt)}`}
        </p>
      )}
    </Stop>
  );
}

function Running({ connectionId, service }: { connectionId: string; service: Service }) {
  const stats = useRemote(statsAtom(`${connectionId}:${service.id}`));
  const place = service.driver === "docker" ? "In its Docker container" : null;
  return (
    <>
      <p className="text-3xl leading-9 font-medium tabular-nums">
        <span className="text-base font-normal text-muted-foreground">Up for </span>
        {stats.startedAt ? <Uptime since={stats.startedAt} /> : "—"}
      </p>
      <p className="text-xs text-muted-foreground empty:hidden">
        {place ??
          (stats.running && stats.processes > 0
            ? count(stats.processes, "process", "processes")
            : "")}
      </p>
      {stats.restarts > 0 && (
        <p className="text-xs text-warning-foreground">
          Crashed and restarted {count(stats.restarts, "time", "times")}
        </p>
      )}
    </>
  );
}
