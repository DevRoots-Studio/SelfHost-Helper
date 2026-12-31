import type { Project } from "@selfhost/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  ExternalLinkIcon,
  FolderInputIcon,
  FolderPlusIcon,
  PencilIcon,
  Settings2Icon,
  Trash2Icon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  Button,
  ColorPicker,
  ContextMenuItem,
  ContextMenuSeparator,
  Dialog,
  Field,
  Input,
} from "../../components/ui";
import { errorMessage } from "../../lib/errors";
import { useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";
import { useAppUrl } from "../projects/app-url";
import { openAppSettings } from "../projects/app-settings/app-settings-state";
import { projectsAtom } from "../projects/atoms";
import { useMe } from "../workspace/use-me";
import {
  buildGroups,
  categoriesAtom,
  collapsedGroupsAtom,
  groupActions,
  importLocalGroups,
  type AppGroup,
} from "./sidebar-state";

export type GroupDialog =
  { mode: "create"; projectId?: string } | { mode: "rename"; group: AppGroup };

/** The workspace's apps in their groups, and what changes them: the sidebar's, and the phone's home. */
export function useAppGroups(connectionId: string) {
  const projects = useRemote(projectsAtom(connectionId));
  const categories = useRemote(categoriesAtom(connectionId));
  const collapsed = useAtomValue(collapsedGroupsAtom(connectionId));
  const { can } = useMe(connectionId);
  const canEdit = can("PROJECT_EDIT");
  const [dialog, setDialog] = useState<GroupDialog | null>(null);

  // Groups made on this device before they were shared move to the engine, once.
  const imported = useRef(false);
  useEffect(() => {
    if (!canEdit || imported.current) return;
    imported.current = true;
    importLocalGroups(connectionId, categories, projects).catch((e: unknown) =>
      toast.error("Couldn't move this device's groups to the engine", {
        description: errorMessage(e),
      }),
    );
  }, [canEdit, connectionId, categories, projects]);

  const groups = buildGroups(categories, projects, collapsed);
  const byId = new Map(projects.map((p) => [p.id, p]));
  const known = new Set(categories.map((c) => c.id));
  const ungrouped = projects.filter((p) => p.categoryId === null || !known.has(p.categoryId));
  /** Run a group change; the menu that started it has closed, so a failure is a toast. */
  const act = (work: Promise<void>) => {
    work.catch((e: unknown) =>
      toast.error("Couldn't change the groups", { description: errorMessage(e) }),
    );
  };
  return { projects, groups, byId, ungrouped, canEdit, act, dialog, setDialog };
}

/** What a group offers when it's right-clicked or held. */
export function GroupMenu({ onRename, onRemove }: { onRename(): void; onRemove(): void }) {
  return (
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
  );
}

/** What an app offers when it's right-clicked or held. */
export function AppMenu({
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
  const { can } = useMe(connectionId);
  const url = useAppUrl(connectionId, project.services[0]);
  const current = groups.find((g) => g.projectIds.includes(project.id));
  return (
    <>
      {url && (
        <ContextMenuItem onClick={() => window.open(url, "_blank")}>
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
            <ContextMenuItem onClick={() => act(groupActions.move(connectionId, project.id, null))}>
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
  );
}

/** Name and color a group: a new one, or one there is. */
export function GroupNameDialog({
  connectionId,
  dialog,
  onClose,
}: {
  connectionId: string;
  dialog: GroupDialog | null;
  onClose(): void;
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
  const save = useAction(async () => {
    if (dialog?.mode === "rename")
      await groupActions.rename(connectionId, dialog.group.id, name.trim(), color);
    else await groupActions.create(connectionId, name.trim(), color, dialog?.projectId);
    onClose();
  });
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
