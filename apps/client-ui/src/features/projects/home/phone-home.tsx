import type { Project } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import {
  BoxesIcon,
  ChevronRightIcon,
  FolderIcon,
  PlayIcon,
  PlusIcon,
  RotateCwIcon,
  SearchIcon,
  SettingsIcon,
  SquareIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Button,
  CardList,
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  Empty,
  Input,
  cardRow,
} from "../../../components/ui";
import { cn } from "../../../lib/cn";
import { count } from "../../../lib/count";
import { colorValue } from "../../../lib/palette";
import { relativeTime } from "../../../lib/relative-time";
import { openSettings } from "../../settings/settings-state";
import { AppMenu, GroupMenu, GroupNameDialog, useAppGroups } from "../../shell/app-groups";
import { groupActions, type AppGroup } from "../../shell/sidebar-state";
import { WorkspaceSwitcher } from "../../shell/workspace-switcher";
import { useMe } from "../../workspace/use-me";
import { openAddApp } from "../add-app/add-app-state";
import { AppIcon } from "../app-icon";
import { useServiceControl } from "../project/service-control";
import { StatusDot, serviceStatus } from "../status";
import { FILTER_FROM, Summary, matchApps, since, useMinute } from "./app-list";

/** The workspace's home on a phone: its apps in their groups, a thumb away. */
export function PhoneHome({ connectionId }: { connectionId: string }) {
  const { projects, groups, byId, ungrouped, canEdit, act, dialog, setDialog } =
    useAppGroups(connectionId);
  const { me, can } = useMe(connectionId);
  const [query, setQuery] = useState("");
  const now = useMinute();
  const canCreate = can("PROJECT_CREATE");
  const row = (project: Project) => (
    <AppRow
      key={project.id}
      connectionId={connectionId}
      project={project}
      now={now}
      menu={
        <AppMenu
          connectionId={connectionId}
          project={project}
          groups={groups}
          canEdit={canEdit}
          act={act}
          onNewGroup={(projectId) => setDialog({ mode: "create", projectId })}
        />
      }
    />
  );
  const searching = query.trim() !== "";
  const shown = matchApps(projects, query);

  return (
    <>
      <header className="flex h-14 shrink-0 items-center gap-1 ps-2.5 pe-2">
        <div className="flex min-w-0 flex-1">
          <WorkspaceSwitcher connectionId={connectionId} />
        </div>
        <Button
          variant="ghost-muted"
          size="icon"
          aria-label="Settings"
          onClick={() => openSettings()}
        >
          <SettingsIcon />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-6 px-4 pt-2 pb-[calc(6rem+var(--safe-bottom))]">
          <div className="flex flex-col gap-1.5">
            <h1 className="font-heading text-3xl leading-tight wrap-anywhere">
              Welcome back, {me.displayName}
            </h1>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              {projects.length === 0 ? (
                "Nothing is running here yet."
              ) : (
                <>
                  <span>{count(projects.length, "app", "apps")}</span>
                  <Summary projects={projects} />
                </>
              )}
            </p>
          </div>

          {projects.length >= FILTER_FROM && (
            <Input
              start={<SearchIcon />}
              type="search"
              enterKeyHint="search"
              placeholder="Filter by name or folder"
              aria-label="Filter apps"
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
          )}

          {projects.length === 0 ? (
            <Empty icon={<BoxesIcon />} title="Run your first app" className="py-16">
              {canCreate
                ? "Pick a folder on the engine's computer, a Git repository or a database, and we'll work out how to run it."
                : "Apps show up here when someone adds them."}
            </Empty>
          ) : searching ? (
            shown.length > 0 ? (
              <CardList>{shown.map(row)}</CardList>
            ) : (
              <Empty
                title={`No apps match “${query.trim()}”`}
                className="py-10"
                action={
                  <Button variant="outline" onClick={() => setQuery("")}>
                    Clear filter
                  </Button>
                }
              />
            )
          ) : (
            <>
              {groups.map((group) => (
                <Group
                  key={group.id}
                  connectionId={connectionId}
                  group={group}
                  menu={
                    canEdit && (
                      <GroupMenu
                        onRename={() => setDialog({ mode: "rename", group })}
                        onRemove={() => act(groupActions.remove(connectionId, group.id))}
                      />
                    )
                  }
                >
                  {group.projectIds.map((id) => {
                    const project = byId.get(id);
                    return project ? row(project) : null;
                  })}
                </Group>
              ))}
              {ungrouped.length > 0 && <CardList>{ungrouped.map(row)}</CardList>}
            </>
          )}
        </div>
      </div>

      {canCreate && (
        <Button
          className="absolute end-4 bottom-[calc(1rem+var(--safe-bottom))] z-10 h-14! rounded-2xl! px-5! text-base shadow-lg"
          onClick={openAddApp}
        >
          <PlusIcon className="size-5" />
          New app
        </Button>
      )}
      <GroupNameDialog
        connectionId={connectionId}
        dialog={dialog}
        onClose={() => setDialog(null)}
      />
    </>
  );
}

/** A group: its name folds it, holding the name changes it. */
function Group({
  connectionId,
  group,
  menu,
  children,
}: {
  connectionId: string;
  group: AppGroup;
  menu: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1">
      <ContextMenu menu={menu}>
        <button
          type="button"
          aria-expanded={!group.collapsed}
          onClick={() => groupActions.toggle(connectionId, group.id)}
          className="flex h-10 w-full min-w-0 items-center gap-2 rounded-lg px-1 text-start text-sm font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:text-foreground"
        >
          <FolderIcon
            className="size-4 shrink-0"
            style={{ color: colorValue(group.color, "currentColor") }}
          />
          <span className="min-w-0 flex-1 truncate">{group.name}</span>
          <span className="text-xs tabular-nums">{group.projectIds.length}</span>
          <ChevronRightIcon
            className={cn(
              "size-4 shrink-0 transition-transform duration-150 ease-out",
              !group.collapsed && "rotate-90",
            )}
          />
        </button>
      </ContextMenu>
      {!group.collapsed &&
        (group.projectIds.length > 0 ? (
          <CardList>{children}</CardList>
        ) : (
          <p className="px-1 text-sm text-muted-foreground">
            No apps in this group. Hold an app to move it here.
          </p>
        ))}
    </section>
  );
}

function AppRow({
  connectionId,
  project,
  now,
  menu,
}: {
  connectionId: string;
  project: Project;
  now: number;
  menu: ReactNode;
}) {
  const service = project.services[0];
  const status = serviceStatus(service);
  const at = since(service);
  return (
    <li>
      <ContextMenu
        menu={
          <>
            {service && (
              <Controls connectionId={connectionId} service={service} name={project.name} />
            )}
            {menu}
          </>
        }
      >
        <Link
          to="/w/$connectionId/p/$projectId"
          params={{ connectionId, projectId: project.id }}
          className={cn(cardRow, "min-h-17")}
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border bg-background">
            <AppIcon project={project} className="size-5" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-medium">{project.name}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
              <StatusDot tone={status.tone} className="me-0.5 size-2 shadow-none" />
              <span className="truncate">
                {status.text}
                {at !== null &&
                  ` · ${service?.status === "running" ? "started " : ""}${relativeTime(at, now)}`}
              </span>
            </span>
          </span>
          <ChevronRightIcon />
        </Link>
      </ContextMenu>
    </li>
  );
}

/** Start, restart or stop from the list, without opening the app. */
function Controls({
  connectionId,
  service,
  name,
}: {
  connectionId: string;
  service: NonNullable<Project["services"][0]>;
  name: string;
}) {
  const { can } = useMe(connectionId);
  const { deploy, stop, running, stoppable, busy } = useServiceControl(connectionId, service, name);
  const canDeploy = can("SERVICE_DEPLOY");
  const canStop = can("SERVICE_CONTROL") && stoppable;
  if (!canDeploy && !canStop) return null;
  return (
    <>
      {canDeploy && (
        <ContextMenuItem disabled={busy} onClick={() => void deploy.run()}>
          {running ? <RotateCwIcon /> : <PlayIcon />}
          {running ? "Restart" : "Start"}
        </ContextMenuItem>
      )}
      {canStop && (
        <ContextMenuItem onClick={() => void stop.run()}>
          <SquareIcon />
          Stop app
        </ContextMenuItem>
      )}
      <ContextMenuSeparator />
    </>
  );
}
