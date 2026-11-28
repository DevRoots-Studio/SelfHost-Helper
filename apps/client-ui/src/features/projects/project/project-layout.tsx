import type { Project, Service } from "@selfhost/contracts";
import { Link, Outlet } from "@tanstack/react-router";
import { ExternalLinkIcon, PlayIcon, RotateCwIcon, SquareIcon } from "lucide-react";
import { Suspense } from "react";
import { Alert, Button, Empty, Skeleton } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { deploymentsAtom, isDeploying, projectAtom, projectsAtom } from "../atoms";
import { ServiceStatus } from "../status";

const TABS = [
  { to: "/w/$connectionId/p/$projectId", label: "Overview", exact: true },
  { to: "/w/$connectionId/p/$projectId/logs", label: "Logs" },
  { to: "/w/$connectionId/p/$projectId/deployments", label: "Deployments" },
  { to: "/w/$connectionId/p/$projectId/settings", label: "Settings" },
] as const;

/**
 * One app: its header (status, actions) and tabs stay mounted; switching tabs swaps only the
 * outlet below them.
 */
export function ProjectLayout({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  if (!project) {
    return (
      <Empty title="This app isn't here anymore" className="pt-24">
        It may have been removed by someone else.
      </Empty>
    );
  }
  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-6 pt-2">
          <ProjectHeader connectionId={connectionId} project={project} />
          <nav className="-mb-px flex gap-1" aria-label="App sections">
            {TABS.map((tab) => (
              <Link
                key={tab.to}
                to={tab.to}
                params={{ connectionId, projectId }}
                activeOptions={{ exact: "exact" in tab }}
                className="relative rounded-t-md px-3 pt-1.5 pb-2.5 text-sm text-muted-foreground outline-none transition-colors after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                activeProps={{ className: "text-foreground! font-medium after:bg-primary" }}
              >
                {tab.label}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      <div className="mx-auto w-full max-w-5xl flex-1 px-6 py-6">
        <Suspense fallback={<TabSkeleton />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}

function ProjectHeader({ connectionId, project }: { connectionId: string; project: Project }) {
  const service = project.services[0];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="truncate text-xl font-semibold tracking-tight">{project.name}</h1>
        <ServiceStatus service={service} />
      </div>
      {service && <ServiceActions connectionId={connectionId} service={service} />}
    </div>
  );
}

function ServiceActions({ connectionId, service }: { connectionId: string; service: Service }) {
  const { can } = useMe(connectionId);
  const changed = () =>
    refresh(projectsAtom(connectionId), deploymentsAtom(`${connectionId}:${service.id}`));
  const deploy = useAction(async () => {
    await (await daemon(connectionId)).services.deploy({ id: service.id });
    changed();
  });
  const stop = useAction(async () => {
    await (await daemon(connectionId)).services.stop({ id: service.id });
    changed();
  });
  const running = service.status === "running";
  const busy = isDeploying(service.latestDeployment);
  const error = deploy.error ?? stop.error;

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex items-center gap-2">
        {service.url && running && (
          <Button
            variant="outline"
            render={<a href={service.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
            Open
          </Button>
        )}
        {can("SERVICE_CONTROL") && (running || service.status === "starting") && (
          <Button variant="outline" disabled={stop.pending} onClick={() => void stop.run()}>
            <SquareIcon />
            {stop.pending ? "Stopping…" : "Stop"}
          </Button>
        )}
        {can("SERVICE_DEPLOY") && (
          <Button disabled={deploy.pending || busy} onClick={() => void deploy.run()}>
            {running ? <RotateCwIcon /> : <PlayIcon />}
            {busy ? "Working…" : running ? "Restart" : "Start"}
          </Button>
        )}
      </div>
      {error && (
        <Alert tone="error" className="py-1.5">
          {error}
        </Alert>
      )}
    </div>
  );
}

function TabSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Skeleton className="h-24" />
      <Skeleton className="h-40" />
    </div>
  );
}
