import type { Project } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { BoxesIcon, ExternalLinkIcon, FolderIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { Button, Empty, Input, PageHeader } from "../../../components/ui";
import { cn } from "../../../lib/cn";
import { count } from "../../../lib/count";
import { usePhone } from "../../../lib/device/phone";
import { relativeTime } from "../../../lib/relative-time";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { projectsAtom } from "../atoms";
import { openAddApp } from "../add-app/add-app-state";
import { AppIcon } from "../app-icon";
import { useIsLocal } from "../app-url";
import { ServiceStatus } from "../status";
import { FILTER_FROM, Summary, matchApps, since, useMinute } from "./app-list";
import { PhoneHome } from "./phone-home";

/** The folder column goes first when the list is narrow (a small window, the sidebar open). */
const COLUMNS =
  "grid-cols-[minmax(0,1fr)_9rem_6.5rem_2rem] @2xl:grid-cols-[minmax(0,1.4fr)_9rem_7rem_minmax(0,1fr)_2rem]";
const FOLDER = "hidden @2xl:flex";

/** Workspace home: every app at a glance, trouble first in the summary. */
export function HomePage({ connectionId }: { connectionId: string }) {
  return usePhone() ? (
    <PhoneHome connectionId={connectionId} />
  ) : (
    <DesktopHome connectionId={connectionId} />
  );
}

function DesktopHome({ connectionId }: { connectionId: string }) {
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

  const shown = matchApps(projects, query);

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
  // The address is on the engine's computer: from another one it leads nowhere.
  const local = useIsLocal(connectionId);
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
      {live && local ? (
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
