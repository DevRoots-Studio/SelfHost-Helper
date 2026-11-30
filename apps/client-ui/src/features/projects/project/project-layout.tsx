import type { PermissionName, Project, Service } from "@selfhost/contracts";
import { Link, Outlet } from "@tanstack/react-router";
import {
  CloudIcon,
  ContainerIcon,
  Code2Icon,
  ExternalLinkIcon,
  GitBranchIcon,
  HistoryIcon,
  LayoutGridIcon,
  PlayIcon,
  RotateCwIcon,
  Settings2Icon,
  SquareIcon,
  SquareTerminalIcon,
  type LucideIcon,
} from "lucide-react";
import { Suspense, type ReactNode } from "react";
import { Badge, Button, Empty, Skeleton, Tooltip } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { openAppSettings } from "../app-settings/app-settings-state";
import { AppIcon } from "../app-icon";
import { deploymentsAtom, isDeploying, projectAtom, projectsAtom } from "../atoms";
import { StatusPill } from "../status";

const TABS: readonly {
  to: string;
  label: string;
  icon: LucideIcon;
  exact?: boolean;
  needs?: PermissionName;
}[] = [
  { to: "/w/$connectionId/p/$projectId", label: "Overview", icon: LayoutGridIcon, exact: true },
  {
    to: "/w/$connectionId/p/$projectId/console",
    label: "Console",
    icon: SquareTerminalIcon,
    needs: "LOGS_VIEW",
  },
  { to: "/w/$connectionId/p/$projectId/code", label: "Code", icon: Code2Icon, needs: "FILES_READ" },
  { to: "/w/$connectionId/p/$projectId/git", label: "Git", icon: GitBranchIcon, needs: "GIT_READ" },
  {
    to: "/w/$connectionId/p/$projectId/tunnel",
    label: "Tunnel",
    icon: CloudIcon,
    needs: "EXPOSURE_VIEW",
  },
  { to: "/w/$connectionId/p/$projectId/deployments", label: "Deployments", icon: HistoryIcon },
];

/**
 * One app: its header and tab bar stay mounted; switching tabs swaps only the outlet. Tabs
 * like Code and Console fill the space; the others scroll.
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
    <div className="flex h-full flex-col">
      <div className="shrink-0 px-6 pt-2">
        <ProjectHeader connectionId={connectionId} project={project} />
      </div>
      <ProjectTabs connectionId={connectionId} projectId={projectId} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Suspense fallback={<TabSkeleton />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}

function ProjectTabs({ connectionId, projectId }: { connectionId: string; projectId: string }) {
  const { can } = useMe(connectionId);
  return (
    <nav
      aria-label="App sections"
      className="mt-3 flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4"
    >
      {TABS.filter((t) => !t.needs || can(t.needs)).map(({ to, label, icon: Icon, exact }) => (
        <Link
          key={to}
          to={to}
          params={{ connectionId, projectId }}
          activeOptions={{ exact: !!exact }}
          className="relative -mb-px flex h-10 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-2.5 text-sm rounded-t-md text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&_svg]:size-3.5"
          activeProps={{
            className: "border-primary! font-medium text-foreground! [&_svg]:text-primary",
          }}
        >
          <Icon />
          {label}
        </Link>
      ))}
    </nav>
  );
}

function ProjectHeader({ connectionId, project }: { connectionId: string; project: Project }) {
  const service = project.services[0];
  const live = service?.url && service.status === "running";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <AppIcon project={project} className="size-6" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="truncate font-heading text-2xl leading-tight tracking-tight">
              {project.name}
            </h1>
            <StatusPill service={service} />
            {service?.driver === "docker" && (
              <Tooltip content="Runs in a Docker container">
                <Badge variant="outline">
                  <ContainerIcon />
                  Docker
                </Badge>
              </Tooltip>
            )}
          </div>
          {live ? (
            <a
              href={service.url!}
              target="_blank"
              rel="noreferrer"
              className="w-fit font-mono text-xs text-muted-foreground hover:text-primary hover:underline"
            >
              {service.url!.replace(/^https?:\/\//, "")}
            </a>
          ) : (
            <span className="truncate font-mono text-xs text-muted-foreground">
              {service?.source.path}
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {service && <ServiceActions connectionId={connectionId} service={service} />}
        <Tooltip content="App settings">
          <Button
            variant="ghost-muted"
            size="icon"
            aria-label="App settings"
            onClick={() => openAppSettings(project.id)}
          >
            <Settings2Icon />
          </Button>
        </Tooltip>
      </div>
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
    <div className="flex items-center gap-2">
      {error && (
        <span className="max-w-64 truncate text-xs text-destructive-foreground" title={error}>
          {error}
        </span>
      )}
      {service.url && running && (
        <Tooltip content="Open in the browser">
          <Button
            variant="outline"
            size="icon"
            aria-label="Open in the browser"
            render={<a href={service.url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
          </Button>
        </Tooltip>
      )}
      {can("SERVICE_CONTROL") && (running || service.status === "starting") && (
        <Button variant="outline" disabled={stop.pending} onClick={() => void stop.run()}>
          <SquareIcon />
          {stop.pending ? "Stopping…" : "Stop"}
        </Button>
      )}
      {can("SERVICE_DEPLOY") && (
        <Button disabled={deploy.pending || busy} onClick={() => void deploy.run()}>
          {running ? <RotateCwIcon className={busy ? "animate-spin" : undefined} /> : <PlayIcon />}
          {busy ? "Working…" : running ? "Restart" : "Start"}
        </Button>
      )}
    </div>
  );
}

function TabSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-6 py-4">
      <Skeleton className="h-24" />
      <Skeleton className="h-40" />
    </div>
  );
}

/** Padding and width for tabs that scroll (Overview, Deployments, Settings, Tunnel). */
export function TabPage({ children }: { children: ReactNode }) {
  return <div className="w-full px-6 pt-5 pb-10">{children}</div>;
}
