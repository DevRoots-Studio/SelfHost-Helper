import type { Project } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { BoxesIcon, ExternalLinkIcon, FolderIcon, PlusIcon } from "lucide-react";
import { Button, Empty, PageHeader } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { projectsAtom } from "../atoms";
import { openAddApp } from "../add-app/add-app-state";
import { AppIcon } from "../app-icon";
import { ServiceStatus } from "../status";

/** Workspace home: every app at a glance. */
export function HomePage({ connectionId }: { connectionId: string }) {
  const projects = useRemote(projectsAtom(connectionId));
  const { me, can } = useMe(connectionId);
  const addButton = can("PROJECT_CREATE") && (
    <Button onClick={openAddApp}>
      <PlusIcon />
      New app
    </Button>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 pt-4 pb-10">
      <PageHeader
        title={`Welcome back, ${me.displayName}`}
        description={
          projects.length === 0
            ? "Nothing is running here yet."
            : `${projects.length} app${projects.length === 1 ? "" : "s"} in this workspace.`
        }
        actions={projects.length > 0 && addButton}
      />
      {projects.length === 0 ? (
        <Empty icon={<BoxesIcon />} title="Run your first app" action={addButton} className="py-20">
          Pick a folder with a website or app and we'll work out how to run it.
        </Empty>
      ) : (
        <div className="flex flex-col">
          <div className="grid grid-cols-[minmax(0,1.4fr)_7rem_minmax(0,1fr)_2rem] gap-4 border-b border-border px-3 pb-2 text-xs font-medium text-muted-foreground">
            <span>App</span>
            <span>Status</span>
            <span>Folder</span>
            <span />
          </div>
          <ul className="flex flex-col">
            {projects.map((project) => (
              <AppRow key={project.id} connectionId={connectionId} project={project} />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function AppRow({ connectionId, project }: { connectionId: string; project: Project }) {
  const service = project.services[0];
  const live = service?.url && service.status === "running";
  return (
    <li className="group relative grid grid-cols-[minmax(0,1.4fr)_7rem_minmax(0,1fr)_2rem] items-center gap-4 border-b border-border/60 px-3 py-3 transition-colors hover:bg-accent/60">
      <Link
        to="/w/$connectionId/p/$projectId"
        params={{ connectionId, projectId: project.id }}
        className="flex min-w-0 items-center gap-3 outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
      >
        <AppIcon project={project} className="size-5" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{project.name}</span>
          {live && (
            <span className="truncate font-mono text-xs text-muted-foreground">
              {service.url!.replace(/^https?:\/\//, "")}
            </span>
          )}
        </span>
      </Link>
      <ServiceStatus service={service} />
      <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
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
          className="relative z-10 flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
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
