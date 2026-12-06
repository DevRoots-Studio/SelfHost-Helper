import type { Project, Service } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { BoxesIcon, ExternalLinkIcon, FolderIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Empty, Input, PageHeader } from "../../../components/ui";
import { cn } from "../../../lib/cn";
import { count } from "../../../lib/count";
import { relativeTime } from "../../../lib/relative-time";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { projectsAtom } from "../atoms";
import { openAddApp } from "../add-app/add-app-state";
import { AppIcon } from "../app-icon";
import { ServiceStatus, StatusDot, serviceStatus, type Tone } from "../status";

/** Past this many apps, a filter helps more than it clutters. */
const FILTER_FROM = 7;
/** The folder column goes first when the list is narrow (a small window, the sidebar open). */
const COLUMNS =
  "grid-cols-[minmax(0,1fr)_9rem_6.5rem_2rem] @2xl:grid-cols-[minmax(0,1.4fr)_9rem_7rem_minmax(0,1fr)_2rem]";
const FOLDER = "hidden @2xl:flex";

/** Workspace home: every app at a glance, trouble first in the summary. */
export function HomePage({ connectionId }: { connectionId: string }) {
  const projects = useRemote(projectsAtom(connectionId));
  const { me, can } = useMe(connectionId);
  const [query, setQuery] = useState("");
  const now = useMinute();
  const addButton = can("PROJECT_CREATE") && (
    <Button onClick={openAddApp}>
      <PlusIcon />
      New app
    </Button>
  );

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length
    ? projects.filter((p) => {
        const hay = `${p.name} ${p.services[0]?.source.path ?? ""}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
    : projects;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pt-4 pb-10">
      <PageHeader
        title={`Welcome back, ${me.displayName}`}
        description={
          projects.length === 0 ? (
            "Nothing is running here yet."
          ) : (
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{count(projects.length, "app", "apps")}</span>
              <Summary projects={projects} />
            </span>
          )
        }
        actions={
          projects.length > 0 && (
            <>
              {projects.length >= FILTER_FROM && (
                <Input
                  className="w-56"
                  start={<SearchIcon />}
                  placeholder="Filter by name or folder"
                  aria-label="Filter apps"
                  value={query}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                />
              )}
              {addButton}
            </>
          )
        }
      />
      {projects.length === 0 ? (
        <Empty icon={<BoxesIcon />} title="Run your first app" action={addButton} className="py-20">
          Pick a folder with a website or app and we'll work out how to run it.
        </Empty>
      ) : (
        <div className="@container flex flex-col">
          <div
            className={`grid ${COLUMNS} gap-4 border-b border-border px-3 pb-2 text-xs font-medium text-muted-foreground`}
          >
            <span>App</span>
            <span>Status</span>
            <span>Since</span>
            <span className={FOLDER}>Folder</span>
            <span />
          </div>
          {shown.length === 0 ? (
            <Empty
              title={`No apps match “${query.trim()}”`}
              className="py-12"
              action={
                <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                  Clear filter
                </Button>
              }
            />
          ) : (
            <ul className="flex flex-col">
              {shown.map((project) => (
                <AppRow key={project.id} connectionId={connectionId} project={project} now={now} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** The clock, a tick a minute: enough for "3 minutes ago". */
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const SUMMARY: { tone: Tone; one: string; other: string }[] = [
  { tone: "red", one: "needs attention", other: "need attention" },
  { tone: "amber", one: "having trouble", other: "having trouble" },
  { tone: "blue", one: "starting", other: "starting" },
  { tone: "green", one: "running", other: "running" },
  { tone: "gray", one: "stopped", other: "stopped" },
];

/** How the workspace is doing in one line: counts by status, trouble first, zeros left out. */
function Summary({ projects }: { projects: readonly Project[] }) {
  const tally = new Map<Tone, number>();
  for (const p of projects) {
    const tone = serviceStatus(p.services[0]).tone;
    tally.set(tone, (tally.get(tone) ?? 0) + 1);
  }
  return (
    <span className="contents">
      {SUMMARY.filter((s) => tally.get(s.tone)).map(({ tone, one, other }) => (
        <span
          key={tone}
          className={
            tone === "red"
              ? "flex items-center gap-1.5 font-medium text-destructive-foreground"
              : "flex items-center gap-1.5"
          }
        >
          <StatusDot tone={tone} />
          <span className="tabular-nums">{count(tally.get(tone)!, one, other)}</span>
        </span>
      ))}
    </span>
  );
}

/** When the app got to its current state: started, stopped or failed. */
function since(service: Service | undefined): number | null {
  const d = service?.latestDeployment;
  if (!d) return null;
  if (service.status === "running" || service.status === "degraded")
    return d.startedAt ?? d.createdAt;
  return d.finishedAt ?? d.startedAt ?? d.createdAt;
}

function AppRow({
  connectionId,
  project,
  now,
}: {
  connectionId: string;
  project: Project;
  now: number;
}) {
  const service = project.services[0];
  const live = service?.url && service.status === "running";
  const at = since(service);
  return (
    <li
      className={`group relative grid ${COLUMNS} items-center gap-4 border-b border-border/60 px-3 py-3 transition-colors hover:bg-accent/60`}
    >
      <Link
        to="/w/$connectionId/p/$projectId"
        params={{ connectionId, projectId: project.id }}
        className="flex min-w-0 items-center gap-3 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      >
        <AppIcon project={project} className="size-5" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{project.name}</span>
          {/* The address whenever the app has one (dimmer while it's stopped), not only while
              it runs: the row keeps its height as the app starts and stops. */}
          {service?.url && (
            <span
              className={cn(
                "truncate font-mono text-xs text-muted-foreground",
                !live && "text-muted-foreground/60",
              )}
            >
              {service.url.replace(/^https?:\/\//, "")}
            </span>
          )}
        </span>
      </Link>
      <ServiceStatus service={service} />
      <span
        className="truncate text-xs text-muted-foreground tabular-nums"
        title={at ? new Date(at).toLocaleString() : undefined}
      >
        {at ? relativeTime(at, now) : "—"}
      </span>
      <span className={`${FOLDER} min-w-0 items-center gap-1.5 text-xs text-muted-foreground`}>
        <FolderIcon className="size-3.5 shrink-0" />
        <span className="truncate" title={service?.source.path}>
          {service?.source.path ?? "—"}
        </span>
      </span>
      {live ? (
        <a
          href={service.url!}
          target="_blank"
          rel="noreferrer"
          className="relative z-10 flex size-7 items-center justify-center rounded-md text-muted-foreground/60 transition-colors group-hover:text-muted-foreground hover:bg-accent hover:text-foreground! focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open ${project.name} in the browser`}
        >
          <ExternalLinkIcon className="size-3.5" />
        </a>
      ) : (
        <span />
      )}
    </li>
  );
}
