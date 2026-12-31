import type { Project, Service } from "@selfhost/contracts";
import { MonitorIcon, UsersIcon } from "lucide-react";
import { Suspense } from "react";
import { Skeleton } from "../../../../../components/ui";
import { cn } from "../../../../../lib/cn";
import { useHost } from "../../../../workspace/host";
import { useIsLocal } from "../../../app-url";
import { serviceStatus } from "../../../status";
import { Address } from "./address";
import { AppStop } from "./app-stop";
import { InternetStop } from "./internet-stop";
import { appLink } from "./link-state";
import { Stop } from "./stop";

/**
 * The way to the app, end to end: from the internet, through this computer's port, to the running
 * process. Each wire is live, so when the app can't be reached the break shows where it is.
 */
export function AppRoute({
  connectionId,
  project,
  service,
  showPublic,
  showStats,
}: {
  connectionId: string;
  project: Project;
  service: Service;
  showPublic: boolean;
  showStats: boolean;
}) {
  const { Host } = useHost(connectionId);
  const local = useIsLocal(connectionId);
  const running = service.status === "running";
  const toApp = appLink(serviceStatus(service).tone);
  const hasPort = service.port !== null;
  return (
    <section
      aria-label="How to reach the app"
      className="rounded-2xl border border-border bg-card p-6 phone:p-4"
    >
      <ol className={cn("grid", hasPort && (showPublic ? "@3xl:grid-cols-3" : "@3xl:grid-cols-2"))}>
        {hasPort && showPublic && (
          <Suspense
            fallback={
              <Stop
                icon={<UsersIcon />}
                label="Anyone on the internet"
                state="off"
                wire={{ state: "off", flowing: false }}
              >
                <Skeleton className="h-6 w-40" />
              </Stop>
            }
          >
            <InternetStop connectionId={connectionId} projectId={project.id} service={service} />
          </Suspense>
        )}
        {hasPort && (
          <Stop
            icon={<MonitorIcon />}
            label={Host}
            state={running ? "on" : "off"}
            wire={{ state: toApp, flowing: running }}
          >
            <Address
              url={service.url ?? `127.0.0.1:${service.port}`}
              note={
                !running
                  ? "Answers once the app is running"
                  : local
                    ? undefined
                    : "Opens only on that computer"
              }
              open={local && running && service.url !== null}
            />
          </Stop>
        )}
        <AppStop
          connectionId={connectionId}
          project={project}
          service={service}
          showStats={showStats}
        />
      </ol>
    </section>
  );
}
