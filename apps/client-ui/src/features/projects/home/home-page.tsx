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
        <div className="rounded-xl border border-dashed border-border">
          <Empty icon={<BoxesIcon />} title="Run your first app" action={addButton}>
            Pick a folder with a website or app and we'll work out how to run it.
          </Empty>
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3">
          {projects.map((project) => (
            <AppCard key={project.id} connectionId={connectionId} project={project} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AppCard({ connectionId, project }: { connectionId: string; project: Project }) {
  const service = project.services[0];
  const live = service?.url && service.status === "running";
  return (
    <li className="group relative flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs/5 transition-colors hover:border-input">
      <div className="flex items-start justify-between gap-2">
        <Link
          to="/w/$connectionId/p/$projectId"
          params={{ connectionId, projectId: project.id }}
          className="min-w-0 text-sm font-semibold outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          <span className="flex items-center gap-2">
            <AppIcon project={project} className="size-4.5" />
            <span className="truncate">{project.name}</span>
          </span>
        </Link>
        {live && (
          <a
            href={service.url!}
            target="_blank"
            rel="noreferrer"
            className="relative z-10 -m-1 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            aria-label={`Open ${project.name} in the browser`}
          >
            <ExternalLinkIcon className="size-3.5" />
          </a>
        )}
      </div>
      <ServiceStatus service={service} />
      <div className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
        <FolderIcon className="size-3.5 shrink-0" />
        <span className="truncate">{service?.source.path ?? "—"}</span>
      </div>
    </li>
  );
}
