import type { Project } from "@selfhost/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  ChevronRightIcon,
  ExternalLinkIcon,
  FolderIcon,
  FolderInputIcon,
  FolderPlusIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  Settings2Icon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  ColorPicker,
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  Dialog,
  Field,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  Tooltip,
} from "../../components/ui";
import { cn } from "../../lib/cn";
import { errorMessage } from "../../lib/errors";
import { colorValue } from "../../lib/palette";
import { useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";
import { openAddApp } from "../projects/add-app/add-app-state";
import { openAppSettings } from "../projects/app-settings/app-settings-state";
import { AppIcon } from "../projects/app-icon";
import { projectsAtom } from "../projects/atoms";
import { StatusDot, serviceStatus } from "../projects/status";
import { useMe } from "../workspace/use-me";
import {
  buildGroups,
  categoriesAtom,
  collapsedGroupsAtom,
  groupActions,
  importLocalGroups,
  type AppGroup,
} from "./sidebar-state";

const row =
  "group/row flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-sm text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring";

type GroupDialog = { mode: "create"; projectId?: string } | { mode: "rename"; group: AppGroup };

/**
 * The workspace's apps, in its groups (shared by everyone, kept on the engine), then the
 * ungrouped ones. Folding a group is remembered on this device only.
 */
export function SidebarApps({ connectionId }: { connectionId: string }) {
  const projects = useRemote(projectsAtom(connectionId));
  const categories = useRemote(categoriesAtom(connectionId));
  const collapsed = useAtomValue(collapsedGroupsAtom(connectionId));
  const { can } = useMe(connectionId);
  const canEdit = can("PROJECT_EDIT");
  const [dialog, setDialog] = useState<GroupDialog | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Groups made on this device before they were shared move to the engine, once.
  const imported = useRef(false);
  useEffect(() => {
    if (!canEdit || imported.current) return;
    imported.current = true;
    importLocalGroups(connectionId, categories, projects).catch((e: unknown) =>
      setError(errorMessage(e)),
    );
  }, [canEdit, connectionId, categories, projects]);

  const groups = buildGroups(categories, projects, collapsed);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const known = new Set(categories.map((c) => c.id));
  const ungrouped = projects.filter((p) => p.categoryId === null || !known.has(p.categoryId));
  /** Run a group change; say so in the sidebar if it fails. */
  const act = (work: Promise<void>) => {
    setError(null);
    work.catch((e: unknown) => setError(errorMessage(e)));
  };
  const rowProps = {
    connectionId,
    groups,
    canEdit,
    act,
    onNewGroup: (projectId: string) => setDialog({ mode: "create", projectId }),
  };

  return (
    <div className="flex min-h-0 flex-col gap-0.5">
      <div className="flex h-7 items-center justify-between ps-2 pe-1">
        <span className="text-xs font-medium text-sidebar-muted-foreground">Apps</span>
        <Menu>
          <Tooltip content="Add">
            <MenuTrigger render={<Button variant="ghost-muted" size="icon-xs" aria-label="Add" />}>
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

      {error && (
        <button
          type="button"
          onClick={() => setError(null)}
          title="Dismiss"
          className="mx-2 rounded-md px-1 py-0.5 text-start text-xs text-destructive-foreground"
        >
          {error}
        </button>
      )}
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
        dialog={dialog}
        onClose={() => setDialog(null)}
        onSubmit={async (name, color) => {
          if (dialog?.mode === "rename")
            await groupActions.rename(connectionId, dialog.group.id, name, color);
          else await groupActions.create(connectionId, name, color, dialog?.projectId);
          setDialog(null);
        }}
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
      <ContextMenu
        menu={
          canEdit ? (
            <>
              <ContextMenuItem onClick={onRename}>
                <PencilIcon />
                Rename group
              </ContextMenuItem>
              <ContextMenuItem variant="destructive" onClick={onRemove}>
                <Trash2Icon />
                Remove group
              </ContextMenuItem>
            </>
          ) : null
        }
      >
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
  const { can } = useMe(connectionId);
  const current = groups.find((g) => g.projectIds.includes(project.id));
  return (
    <ContextMenu
      menu={
        <>
          {service?.url && service.status === "running" && (
            <ContextMenuItem onClick={() => window.open(service.url!, "_blank")}>
              <ExternalLinkIcon />
              Open in browser
            </ContextMenuItem>
          )}
          {canEdit && (
            <>
              {groups
                .filter((g) => g.id !== current?.id)
                .map((g) => (
                  <ContextMenuItem
                    key={g.id}
                    onClick={() => act(groupActions.move(connectionId, project.id, g.id))}
                  >
                    <FolderInputIcon />
                    Move to {g.name}
                  </ContextMenuItem>
                ))}
              {current && (
                <ContextMenuItem
                  onClick={() => act(groupActions.move(connectionId, project.id, null))}
                >
                  <FolderInputIcon />
                  Take out of {current.name}
                </ContextMenuItem>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem onClick={() => onNewGroup(project.id)}>
                <FolderPlusIcon />
                New group with this app
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ContextMenuItem onClick={() => openAppSettings(project.id)}>
            <Settings2Icon />
            Settings…
          </ContextMenuItem>
          {can("PROJECT_DELETE") && (
            <ContextMenuItem
              variant="destructive"
              onClick={() => openAppSettings(project.id, "danger")}
            >
              <Trash2Icon />
              Remove…
            </ContextMenuItem>
          )}
        </>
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

function GroupNameDialog({
  dialog,
  onClose,
  onSubmit,
}: {
  dialog: GroupDialog | null;
  onClose(): void;
  onSubmit(name: string, color: string | null): Promise<void>;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<string | null>(null);
  const [lastDialog, setLastDialog] = useState(dialog);
  // Reset the fields whenever a new dialog opens (render-time sync, no effect needed).
  if (dialog !== lastDialog) {
    setLastDialog(dialog);
    setName(dialog?.mode === "rename" ? dialog.group.name : "");
    setColor(dialog?.mode === "rename" ? (dialog.group.color ?? null) : null);
  }
  const save = useAction(() => onSubmit(name.trim(), color));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) void save.run();
  };
  return (
    <Dialog
      open={dialog !== null}
      onOpenChange={(open) => !open && onClose()}
      title={dialog?.mode === "rename" ? "Rename group" : "New group"}
      description="Everyone in this workspace sees the same groups."
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name">
          <Input
            autoFocus
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Websites"
          />
        </Field>
        <Field label="Color">
          <ColorPicker value={color} onChange={setColor} />
        </Field>
        {save.error && <p className="text-sm text-destructive-foreground">{save.error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim() || save.pending}>
            {dialog?.mode === "rename" ? "Rename" : "Create group"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
