import type { PermissionName, Project, Service } from "@selfhost/contracts";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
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
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Empty,
  ScreenBar,
  Skeleton,
  SkeletonText,
  SwapLabel,
  Tooltip,
} from "../../../components/ui";
import { usePhone } from "../../../lib/device/phone";
import { useRemote } from "../../../lib/state/remote";
import { cn } from "../../../lib/cn";
import { isMac } from "../../../lib/platform";
import { useMe } from "../../workspace/use-me";
import { openAppSettings } from "../app-settings/app-settings-state";
import { AppIcon } from "../app-icon";
import { isDeploying, projectAtom } from "../atoms";
import { StatusDot, StatusPill, serviceStatus } from "../status";
import { useAppUrl, useIsLocal } from "../app-url";
import { useServiceControl } from "./service-control";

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
  const phone = usePhone();
  if (!project) return <Gone connectionId={connectionId} phone={phone} />;
  const path = useRouterState({ select: (s) => s.location.pathname });
  // The tab's own segment ("" for Overview): its content fades in when it changes.
  const tab = path.split(`/p/${projectId}`)[1]?.split("/")[1] ?? "";
  const content = useTabFadeIn(tab);
  return (
    // In a short window (280 CSS px at 200% zoom) the header scrolls away with the page, the
    // tab bar sticks, and the tab gets the whole height under it (F4).
    <div className="group/page flex h-full flex-col short:h-auto">
      {phone ? (
        <PhoneHeader connectionId={connectionId} project={project} overview={tab === ""} />
      ) : (
        <div className="shrink-0 px-6 pt-2">
          <ProjectHeader connectionId={connectionId} project={project} />
        </div>
      )}
      <ProjectTabs
        connectionId={connectionId}
        projectId={projectId}
        path={path}
        deploying={isDeploying(project.services[0]?.latestDeployment)}
      />
      <div className="relative min-h-0 flex-1 overflow-y-auto short:h-[calc(100dvh-var(--titlebar-height)-2.5rem)] short:flex-none">
        <div ref={content} className="h-full short:h-auto">
          <Suspense fallback={<TabSkeleton />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

/** The app was removed while it was open, or since the link to it was made. */
function Gone({ connectionId, phone }: { connectionId: string; phone: boolean }) {
  const navigate = useNavigate();
  return (
    <>
      {phone && (
        <ScreenBar
          title="App"
          onBack={() => void navigate({ to: "/w/$connectionId", params: { connectionId } })}
        />
      )}
      <Empty title="This app isn't here anymore" className="pt-24">
        It may have been removed by someone else.
      </Empty>
    </>
  );
}

/**
 * A tab's content rises 4px and fades in when the tab changes (180 ms, the app's ease-out; only
 * the fade under reduced motion). Played on the same element rather than remounting it under a
 * key: a remount gave the route a new Suspense boundary, and switching then waited for a frame.
 */
function useTabFadeIn(tab: string) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    if (!el) return;
    // A quick second switch starts over instead of stacking on the first.
    for (const running of el.getAnimations()) running.cancel();
    const rise = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "0px" : "4px";
    el.animate(
      [
        { opacity: 0, translate: `0 ${rise}` },
        { opacity: 1, translate: "0 0" },
      ],
      { duration: 180, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    );
  }, [tab]);
  return ref;
}

function ProjectTabs({
  connectionId,
  projectId,
  path,
  deploying,
}: {
  connectionId: string;
  projectId: string;
  path: string;
  /** A start or restart is under way: the Deployments tab says so wherever you are. */
  deploying: boolean;
}) {
  const { can } = useMe(connectionId);
  const tabs = TABS.filter((t) => !t.needs || can(t.needs));
  const navigate = useNavigate();
  // K3: Ctrl/⌘+1…6 go to the tabs this person can see, in order. By key code, so it works on
  // keyboards whose digits need Shift (AZERTY).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      const tab = digit ? tabs[Number(digit) - 1] : undefined;
      if (!tab) return;
      event.preventDefault();
      void navigate({ to: tab.to, params: { connectionId, projectId } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tabs, navigate, connectionId, projectId]);
  const nav = useRef<HTMLElement>(null);
  const marker = useRef<HTMLSpanElement>(null);
  // The marker glides from tab to tab, but lands without moving the first time and after a
  // resize, so it never sweeps in from the edge.
  const placed = useRef(false);
  const place = useCallback(
    (glide: boolean) => {
      const el = nav.current;
      const bar = marker.current;
      if (!el || !bar) return;
      // Found by href: when the path changes, the links haven't moved aria-current yet.
      const current = [...el.querySelectorAll("a")].find((a) => a.pathname === path);
      bar.style.opacity = current ? "1" : "0";
      if (!current) return;
      bar.style.transitionDuration = glide && placed.current ? "" : "0s";
      bar.style.translate = `${current.offsetLeft + 6}px 0`;
      bar.style.width = `${current.offsetWidth - 12}px`;
      placed.current = true;
    },
    [path],
  );
  useLayoutEffect(() => place(true), [place]);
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
    const observer = new ResizeObserver(() => {
      measure();
      place(false);
    });
    observer.observe(el);
    // Tab widths change when the interface font finishes loading.
    void document.fonts?.ready.then(() => place(false));
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [path, measure, place]);
  return (
    <nav
      ref={nav}
      aria-label="App sections"
      onScroll={measure}
      className={cn(
        "relative mt-2 flex shrink-0 gap-0.5 overflow-x-auto border-b border-border bg-background px-4 [scrollbar-width:none] phone:mt-0 phone:gap-0 phone:px-2 short:sticky short:top-0 short:z-10",
        more.end && !more.start && "mask-r-from-[calc(100%-2.5rem)]",
        more.start && !more.end && "mask-l-from-[calc(100%-2.5rem)]",
        more.start && more.end && "mask-x-from-[calc(100%-2.5rem)]",
      )}
    >
      {tabs.map(({ to, label, icon: Icon, exact }, i) => (
        <Link
          key={to}
          to={to}
          params={{ connectionId, projectId }}
          activeOptions={{ exact: !!exact }}
          aria-keyshortcuts={`${isMac() ? "Meta" : "Control"}+${i + 1}`}
          // The link is the full height of the bar; the pill inside it is what lights up.
          className="group/tab flex h-11 shrink-0 items-center text-sm text-muted-foreground outline-none hover:text-foreground aria-[current=page]:text-foreground touch:h-12 [&_svg]:size-3.5"
        >
          <span className="flex h-8 items-center gap-1.5 rounded-md px-2.5 transition-colors duration-150 group-hover/tab:bg-accent/70 group-focus-visible/tab:ring-2 group-focus-visible/tab:ring-ring group-aria-[current=page]/tab:font-medium group-aria-[current=page]/tab:[&_svg]:text-primary">
            <Icon className="phone:hidden" />
            {/* As wide as its bold self: the current tab turning bold doesn't push the rest. */}
            <span className="inline-grid">
              <span className="col-start-1 row-start-1">{label}</span>
              <span aria-hidden="true" className="invisible col-start-1 row-start-1 font-medium">
                {label}
              </span>
            </span>
            {to.endsWith("/deployments") && deploying && (
              <>
                <span
                  aria-hidden="true"
                  className="size-1.5 animate-pulse rounded-full bg-primary"
                />
                <span className="sr-only">, starting</span>
              </>
            )}
          </span>
        </Link>
      ))}
      {/* One marker under the current tab that moves between tabs, instead of each tab
          drawing its own underline: the eye follows it to where you went. */}
      <span
        ref={marker}
        aria-hidden="true"
        className="pointer-events-none absolute start-0 bottom-0 h-0.5 rounded-full bg-primary opacity-0 transition-[translate,width] duration-220 ease-out motion-reduce:transition-none"
      />
    </nav>
  );
}

type ServiceControl = ReturnType<typeof useServiceControl>;

/**
 * The app's bar on a phone: back to the list, how it's doing, and its controls. On the Overview
 * they have a line of their own; the other tabs need the height, so there it's one button in the
 * bar.
 */
function PhoneHeader({
  connectionId,
  project,
  overview,
}: {
  connectionId: string;
  project: Project;
  overview: boolean;
}) {
  const service = project.services[0];
  if (!service) return <PhoneBar connectionId={connectionId} project={project} />;
  return (
    <PhoneServiceHeader
      connectionId={connectionId}
      project={project}
      service={service}
      overview={overview}
    />
  );
}

/** One set of controls for both places, so a start under way is known on every tab. */
function PhoneServiceHeader({
  connectionId,
  project,
  service,
  overview,
}: {
  connectionId: string;
  project: Project;
  service: Service;
  overview: boolean;
}) {
  const control = useServiceControl(connectionId, service, project.name);
  return (
    <PhoneBar
      connectionId={connectionId}
      project={project}
      action={!overview && <StartIconButton connectionId={connectionId} control={control} />}
    >
      {overview && (
        // Out of the way while writing notes: the keyboard already takes half the screen. For as
        // long as they're open, not only focused, so nothing moves under a tap on Save.
        <div className="px-4 pt-1 pb-1.5 group-has-[textarea]/page:hidden empty:hidden">
          <ServiceButtons connectionId={connectionId} service={service} control={control} />
        </div>
      )}
    </PhoneBar>
  );
}

function PhoneBar({
  connectionId,
  project,
  action,
  children,
}: {
  connectionId: string;
  project: Project;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const service = project.services[0];
  const status = serviceStatus(service);
  return (
    <div className="shrink-0">
      <ScreenBar
        icon={<AppIcon project={project} className="size-6" />}
        title={<h1 className="truncate">{project.name}</h1>}
        subtitle={
          <span className="flex items-center gap-1.5">
            <StatusDot tone={status.tone} className="ms-0.5 size-1.5 shadow-none" />
            {status.text}
            {service?.driver === "docker" && " in Docker"}
          </span>
        }
        backLabel="Back to apps"
        onBack={() => void navigate({ to: "/w/$connectionId", params: { connectionId } })}
        actions={
          <>
            {action}
            <Button
              variant="ghost-muted"
              size="icon"
              aria-label="App settings"
              onClick={() => openAppSettings(project.id)}
            >
              <Settings2Icon />
            </Button>
          </>
        }
      />
      {children}
    </div>
  );
}

/** Start or restart, as one icon. */
function StartIconButton({
  connectionId,
  control: { deploy, running, busy },
}: {
  connectionId: string;
  control: ServiceControl;
}) {
  const { can } = useMe(connectionId);
  if (!can("SERVICE_DEPLOY")) return null;
  return (
    <Button
      variant="ghost-muted"
      size="icon"
      aria-label={busy ? "Working…" : running ? "Restart" : "Start"}
      disabled={deploy.pending || busy}
      onClick={() => void deploy.run()}
    >
      {running || busy ? (
        <RotateCwIcon className={busy ? "animate-spin" : undefined} />
      ) : (
        <PlayIcon />
      )}
    </Button>
  );
}

function ProjectHeader({ connectionId, project }: { connectionId: string; project: Project }) {
  const service = project.services[0];
  const live = service?.url && service.status === "running";
  const local = useIsLocal(connectionId);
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
          {live && local ? (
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
  const control = useServiceControl(connectionId, service, name);
  return <ServiceButtons connectionId={connectionId} service={service} control={control} />;
}

function ServiceButtons({
  connectionId,
  service,
  control: { deploy, stop, running, stoppable, busy },
}: {
  connectionId: string;
  service: Service;
  control: ServiceControl;
}) {
  const { can } = useMe(connectionId);
  const url = useAppUrl(connectionId, service);

  return (
    <div className="flex items-center gap-2 phone:flex-row-reverse phone:[&_span[aria-hidden=true]]:hidden phone:[&>button]:flex-1">
      {url && (
        <Tooltip content="Open in the browser">
          <Button
            variant="outline"
            size="icon"
            aria-label="Open in the browser"
            render={<a href={url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon />
          </Button>
        </Tooltip>
      )}
      {can("SERVICE_CONTROL") && stoppable && (
        <Button variant="outline" disabled={stop.pending} onClick={() => void stop.run()}>
          <SquareIcon />
          <SwapLabel
            show={stop.pending ? "Stopping…" : "Stop app"}
            all={["Stop app", "Stopping…"]}
          />
        </Button>
      )}
      {can("SERVICE_DEPLOY") && (
        <Button disabled={deploy.pending || busy} onClick={() => void deploy.run()}>
          {running ? <RotateCwIcon className={busy ? "animate-spin" : undefined} /> : <PlayIcon />}
          <SwapLabel
            show={busy ? "Working…" : running ? "Restart" : "Start"}
            all={["Start", "Restart", "Working…"]}
          />
        </Button>
      )}
    </div>
  );
}

function TabSkeleton() {
  return (
    <div className="flex flex-col gap-8 px-6 pt-5 pb-10 phone:px-4">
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
  return <div className="w-full px-6 pt-5 pb-10 phone:px-4 phone:pb-safe">{children}</div>;
}
