import type { PermissionName, Project, Service } from "@selfhost/contracts";
import { Link, Outlet, useRouterState } from "@tanstack/react-router";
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
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Empty, Skeleton, SkeletonText, Tooltip } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { errorMessage } from "../../../lib/errors";
import { toast } from "sonner";
import { cn } from "../../../lib/cn";
import { useMe } from "../../workspace/use-me";
import { openAppSettings } from "../app-settings/app-settings-state";
import { deployRequestFailed, watchDeploy, watchedDeployment } from "../deploy-toasts";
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
    // In a short window (280 CSS px at 200% zoom) the header scrolls away with the page, the
    // tab bar sticks, and the tab gets the whole height under it (F4).
    <div className="flex h-full flex-col short:h-auto">
      <div className="shrink-0 px-6 pt-2">
        <ProjectHeader connectionId={connectionId} project={project} />
      </div>
      <ProjectTabs connectionId={connectionId} projectId={projectId} />
      <div className="min-h-0 flex-1 overflow-y-auto short:h-[calc(100dvh-var(--titlebar-height)-2.5rem)] short:flex-none">
        <Suspense fallback={<TabSkeleton />}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}

function ProjectTabs({ connectionId, projectId }: { connectionId: string; projectId: string }) {
  const { can } = useMe(connectionId);
  const nav = useRef<HTMLElement>(null);
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Which edges have more tabs past them, so the bar can fade there (F4).
  const [more, setMore] = useState({ start: false, end: false });
  const measure = useCallback(() => {
    const el = nav.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((m) => (m.start === start && m.end === end ? m : { start, end }));
  }, []);
  useEffect(() => {
    const el = nav.current;
    if (!el) return;
    // Keep the active tab in view. Found by href: when the path changes, the links haven't
    // moved aria-current yet. Scrolled by hand, after layout, so only the bar moves.
    const frame = requestAnimationFrame(() => {
      const current = [...el.querySelectorAll("a")].find((a) => a.pathname === path);
      if (!current) return;
      const tab = current.getBoundingClientRect();
      const bar = el.getBoundingClientRect();
      const room = 40; // past the faded edge
      if (tab.right > bar.right - room) el.scrollLeft += tab.right - bar.right + room;
      else if (tab.left < bar.left + room) el.scrollLeft -= bar.left + room - tab.left;
      measure();
    });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [path, measure]);
  return (
    <nav
      ref={nav}
      aria-label="App sections"
      onScroll={measure}
      className={cn(
        "mt-3 flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-background px-4 [scrollbar-width:none] short:sticky short:top-0 short:z-10",
        more.end && !more.start && "mask-r-from-[calc(100%-2.5rem)]",
        more.start && !more.end && "mask-l-from-[calc(100%-2.5rem)]",
        more.start && more.end && "mask-x-from-[calc(100%-2.5rem)]",
      )}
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
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="min-w-0 font-heading text-2xl leading-tight tracking-tight wrap-anywhere">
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
        {service && (
          <ServiceActions connectionId={connectionId} service={service} name={project.name} />
        )}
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

function ServiceActions({
  connectionId,
  service,
  name,
}: {
  connectionId: string;
  service: Service;
  name: string;
}) {
  const { can } = useMe(connectionId);
  const changed = () =>
    refresh(projectsAtom(connectionId), deploymentsAtom(`${connectionId}:${service.id}`));
  const running = service.status === "running";
  // The result lands later, maybe in another tab: a toast follows it there (deploy-toasts).
  const deploy = useAction(async () => {
    watchDeploy(service.id, name, running);
    try {
      const deployment = await (await daemon(connectionId)).services.deploy({ id: service.id });
      watchedDeployment(service.id, deployment.id);
    } catch (error) {
      deployRequestFailed(service.id, name, errorMessage(error));
    }
    changed();
  });
  const stop = useAction(async () => {
    try {
      await (await daemon(connectionId)).services.stop({ id: service.id });
    } catch (error) {
      toast.error(`Couldn't stop ${name}`, {
        description: errorMessage(error),
        duration: Infinity,
        closeButton: true,
      });
    }
    changed();
  });
  const busy = isDeploying(service.latestDeployment);

  return (
    <div className="flex items-center gap-2">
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
    <div className="flex flex-col gap-8 px-6 pt-5 pb-10">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-3 w-10" />
            <Skeleton className="h-6 w-16" />
          </div>
        ))}
      </div>
      <Skeleton className="h-40" />
      <SkeletonText lines={3} />
    </div>
  );
}

/** Padding and width for tabs that scroll (Overview, Deployments, Settings, Tunnel). */
export function TabPage({ children }: { children: ReactNode }) {
  return <div className="w-full px-6 pt-5 pb-10">{children}</div>;
}
