import type { Project } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon, FolderIcon, FolderPlusIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Button,
  ContextMenu,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  Tooltip,
} from "../../components/ui";
import { cn } from "../../lib/cn";
import { colorValue } from "../../lib/palette";
import { openAddApp } from "../projects/add-app/add-app-state";
import { AppIcon } from "../projects/app-icon";
import { StatusDot, serviceStatus } from "../projects/status";
import { useMe } from "../workspace/use-me";
import { AppMenu, GroupMenu, GroupNameDialog, useAppGroups } from "./app-groups";
import { groupActions, type AppGroup } from "./sidebar-state";

const row =
  "group/row flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring";

/**
 * The workspace's apps, in its groups (shared by everyone, kept on the engine), then the
 * ungrouped ones. Folding a group is remembered on this device only.
 */
export function SidebarApps({ connectionId }: { connectionId: string }) {
  const { projects, groups, byId, ungrouped, canEdit, act, dialog, setDialog } =
    useAppGroups(connectionId);
  const { can } = useMe(connectionId);
  const rowProps = {
    connectionId,
    groups,
    canEdit,
    act,
    onNewGroup: (projectId: string) => setDialog({ mode: "create", projectId }),
  };

  return (
    <div className="flex min-h-0 flex-col gap-0.5">
      <div className="flex h-7 items-center justify-between ps-2 pe-0">
        <span className="text-xs font-medium text-sidebar-muted-foreground">Apps</span>
        <Menu>
          <Tooltip content="Add">
            <MenuTrigger
              render={
                <Button variant="ghost-muted" size="icon-xs" className="-me-px" aria-label="Add" />
              }
            >
              <PlusIcon />
            </MenuTrigger>
          </Tooltip>
          <MenuPopup align="end">
            {can("PROJECT_CREATE") && (
              <MenuItem onClick={openAddApp}>
                <PlusIcon />
                New app
              </MenuItem>
            )}
            {canEdit && (
              <MenuItem onClick={() => setDialog({ mode: "create" })}>
                <FolderPlusIcon />
                New group
              </MenuItem>
            )}
          </MenuPopup>
        </Menu>
      </div>

      {groups.map((group) => (
        <SidebarGroup
          key={group.id}
          connectionId={connectionId}
          group={group}
          canEdit={canEdit}
          onRename={() => setDialog({ mode: "rename", group })}
          onRemove={() => act(groupActions.remove(connectionId, group.id))}
        >
          {group.projectIds.map((id) => {
            const project = byId.get(id);
            return project ? <AppRow key={id} project={project} {...rowProps} /> : null;
          })}
        </SidebarGroup>
      ))}
      {ungrouped.map((project) => (
        <AppRow key={project.id} project={project} {...rowProps} />
      ))}
      {projects.length === 0 && (
        <p className="px-2 py-1 text-xs text-sidebar-muted-foreground">No apps yet.</p>
      )}

      <GroupNameDialog
        connectionId={connectionId}
        dialog={dialog}
        onClose={() => setDialog(null)}
      />
    </div>
  );
}

function SidebarGroup({
  connectionId,
  group,
  canEdit,
  onRename,
  onRemove,
  children,
}: {
  connectionId: string;
  group: AppGroup;
  canEdit: boolean;
  onRename(): void;
  onRemove(): void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5" data-group={group.id}>
      <ContextMenu menu={canEdit ? <GroupMenu onRename={onRename} onRemove={onRemove} /> : null}>
        <button
          type="button"
          aria-expanded={!group.collapsed}
          onClick={() => groupActions.toggle(connectionId, group.id)}
          className={cn(row, "text-sidebar-muted-foreground hover:text-sidebar-foreground")}
        >
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 transition-transform duration-150 ease-out",
              !group.collapsed && "rotate-90",
            )}
          />
          <FolderIcon
            className="size-3.5 shrink-0"
            style={{ color: colorValue(group.color, "currentColor") }}
          />
          <span className="min-w-0 flex-1 truncate text-start text-xs font-medium">
            {group.name}
          </span>
          <span className="text-2xs tabular-nums opacity-70">{group.projectIds.length}</span>
        </button>
      </ContextMenu>
      {!group.collapsed && <div className="flex flex-col gap-0.5 ps-3">{children}</div>}
    </div>
  );
}

function AppRow({
  connectionId,
  project,
  groups,
  canEdit,
  act,
  onNewGroup,
}: {
  connectionId: string;
  project: Project;
  groups: readonly AppGroup[];
  canEdit: boolean;
  act(work: Promise<void>): void;
  onNewGroup(projectId: string): void;
}) {
  const service = project.services[0];
  const status = serviceStatus(service);
  return (
    <ContextMenu
      menu={
        <AppMenu
          connectionId={connectionId}
          project={project}
          groups={groups}
          canEdit={canEdit}
          act={act}
          onNewGroup={onNewGroup}
        />
      }
    >
      <Link
        to="/w/$connectionId/p/$projectId"
        params={{ connectionId, projectId: project.id }}
        className={row}
        activeProps={{
          className: "bg-sidebar-row-active font-medium shadow-xs/5 hover:bg-sidebar-row-active",
        }}
        title={`${project.name} — ${status.text}`}
      >
        <AppIcon project={project} />
        <span className="min-w-0 flex-1 truncate">{project.name}</span>
        {status.tone !== "gray" && <StatusDot tone={status.tone} className="size-1.5" />}
      </Link>
    </ContextMenu>
  );
}
