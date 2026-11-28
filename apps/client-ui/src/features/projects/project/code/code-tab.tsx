import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  CircleIcon,
  Code2Icon,
  FilePlusIcon,
  FolderPlusIcon,
  ListCollapseIcon,
  Loader2Icon,
  RefreshCwIcon,
  SaveIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Empty,
  Field,
  Input,
  Tooltip,
} from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { cn } from "../../../../lib/cn";
import { errorMessage } from "../../../../lib/errors";
import { isMac } from "../../../../lib/platform";
import { refresh } from "../../../../lib/state/registry";
import { useRemote } from "../../../../lib/state/remote";
import { useAction } from "../../../../lib/state/use-action";
import { useMe } from "../../../workspace/use-me";
import { folderAtom, projectAtom } from "../../atoms";
import { codeWorkspace, useCodeWorkspace, type CodeWorkspace } from "./code-workspace";
import { editorExtensions } from "./editor-setup";
import { FileTree, type TreeAction } from "./file-tree";

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const nameOf = (path: string) => path.split("/").pop() ?? path;

/** A small code editor for the app's folder (16-v0-feature-parity "Monaco editor", "File tree"). */
export function CodeTab({ connectionId, projectId }: { connectionId: string; projectId: string }) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  if (!service) return null;
  return <CodeWorkbench key={service.id} connectionId={connectionId} serviceId={service.id} />;
}

function CodeWorkbench({ connectionId, serviceId }: { connectionId: string; serviceId: string }) {
  const ws = codeWorkspace(serviceId);
  const snapshot = useCodeWorkspace(ws);
  const { can } = useMe(connectionId);
  const canWrite = can("FILES_WRITE");
  const [action, setAction] = useState<TreeAction | null>(null);
  const folderKey = (path: string) => folderAtom(`${connectionId}:${serviceId}:${path}`);

  const load = async (path: string) => {
    ws.open(path);
    const existing = ws.file(path);
    if (existing && !existing.loading) return;
    try {
      const file = await (await daemon(connectionId)).files.read({ id: serviceId, path });
      const note = file.binary
        ? "This is a binary file, so it can't be shown here."
        : file.tooLarge
          ? "This file is too large to edit here."
          : null;
      ws.update(path, {
        loading: false,
        saved: file.content ?? "",
        modifiedAt: file.modifiedAt,
        readOnly: !canWrite || file.content === null,
        note,
        state: null,
      });
    } catch (error) {
      ws.update(path, { loading: false, note: errorMessage(error), readOnly: true });
    }
  };

  const save = async (path: string, force = false) => {
    const file = ws.file(path);
    if (!file?.state || file.readOnly) return;
    const content = file.state.doc.toString();
    try {
      const result = await (
        await daemon(connectionId)
      ).files.write({
        id: serviceId,
        path,
        content,
        ...(!force && { expectedModifiedAt: file.modifiedAt }),
      });
      ws.update(path, {
        saved: content,
        modifiedAt: result.modifiedAt,
        note: null,
        conflict: false,
      });
      ws.edited(path, ws.file(path)!.state!);
    } catch (error) {
      const conflict = (error as { code?: unknown } | null)?.code === "CONFLICT";
      ws.update(path, {
        note: conflict ? "This file changed on disk since you opened it." : errorMessage(error),
        conflict,
      });
    }
  };

  const reload = async (path: string) => {
    ws.update(path, { loading: true, note: null, conflict: false, state: null, dirty: false });
    const file = await (
      await daemon(connectionId)
    ).files
      .read({ id: serviceId, path })
      .catch(() => null);
    ws.update(path, {
      loading: false,
      saved: file?.content ?? "",
      modifiedAt: file?.modifiedAt ?? 0,
    });
  };

  return (
    <div className="flex h-full px-6 pt-1 pb-6">
      <div className="flex min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-card shadow-xs/5">
        <aside className="flex w-64 shrink-0 flex-col border-r border-border">
          <div className="flex h-9 shrink-0 items-center justify-between border-b border-border ps-3 pe-1">
            <span className="text-xs font-medium text-muted-foreground">Files</span>
            <div className="flex items-center">
              {canWrite && (
                <>
                  <Tooltip content="New file">
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label="New file"
                      onClick={() => setAction({ kind: "new-file", folder: "" })}
                    >
                      <FilePlusIcon />
                    </Button>
                  </Tooltip>
                  <Tooltip content="New folder">
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label="New folder"
                      onClick={() => setAction({ kind: "new-folder", folder: "" })}
                    >
                      <FolderPlusIcon />
                    </Button>
                  </Tooltip>
                </>
              )}
              <Tooltip content="Refresh">
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label="Refresh"
                  onClick={() => refresh(...[...snapshot.expanded].map(folderKey))}
                >
                  <RefreshCwIcon />
                </Button>
              </Tooltip>
              <Tooltip content="Collapse folders">
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label="Collapse folders"
                  onClick={() => ws.collapseAll()}
                >
                  <ListCollapseIcon />
                </Button>
              </Tooltip>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            <FileTree
              connectionId={connectionId}
              serviceId={serviceId}
              snapshot={snapshot}
              canWrite={canWrite}
              onOpen={(path) => void load(path)}
              onToggle={(path) => ws.toggle(path)}
              onAction={setAction}
            />
          </div>
        </aside>
        <EditorPane
          ws={ws}
          onSave={(p) => void save(p)}
          onOverwrite={(p) => void save(p, true)}
          onReload={(p) => void reload(p)}
        />
      </div>
      <FileActionDialog
        connectionId={connectionId}
        serviceId={serviceId}
        action={action}
        onClose={() => setAction(null)}
        onDone={(done) => {
          refresh(folderKey(done.refresh));
          if (done.open) {
            if (!ws.expanded.has(done.refresh)) ws.toggle(done.refresh);
            void load(done.open);
          }
          if (done.moved) ws.moved(done.moved.from, done.moved.to);
          setAction(null);
        }}
      />
    </div>
  );
}

function EditorPane({
  ws,
  onSave,
  onOverwrite,
  onReload,
}: {
  ws: CodeWorkspace;
  onSave(path: string): void;
  onOverwrite(path: string): void;
  onReload(path: string): void;
}) {
  const { files, active } = useCodeWorkspace(ws);
  const file = files.find((f) => f.path === active);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saveRef = useRef(onSave);
  useLayoutEffect(() => {
    saveRef.current = onSave;
  });

  // One editor; each file keeps its own state (undo history, selection) when switching.
  useEffect(() => {
    if (!host.current) return;
    const v = new EditorView({ parent: host.current });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, []);

  const path = file?.path;
  const readOnly = file?.readOnly ?? true;
  const loading = file?.loading ?? true;
  const hasContent = !!file && !file.loading && (file.note === null || file.conflict);
  useEffect(() => {
    const v = view.current;
    if (!v || !path || !hasContent) return;
    const current = ws.file(path);
    if (!current) return;
    let state = current.state;
    if (!state) {
      state = EditorState.create({
        doc: current.saved,
        extensions: editorExtensions({
          path,
          readOnly,
          onSave: () => saveRef.current(path),
          onChange: (next) => ws.edited(path, next),
        }),
      });
      ws.edited(path, state);
    }
    v.setState(state);
    v.focus();
  }, [ws, path, readOnly, loading, hasContent]);

  const mod = isMac() ? "⌘" : "Ctrl+";
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-stretch overflow-x-auto border-b border-border bg-muted/40">
        {files.map((f) => (
          <div
            key={f.path}
            className={cn(
              "group flex shrink-0 items-center gap-1.5 border-r border-border ps-3 pe-1.5 text-[13px]",
              f.path === active
                ? "bg-card text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <button
              type="button"
              className="max-w-48 truncate outline-none"
              title={f.path}
              onClick={() => ws.select(f.path)}
            >
              {nameOf(f.path)}
            </button>
            <button
              type="button"
              aria-label={`Close ${nameOf(f.path)}`}
              onClick={() => {
                if (!f.dirty || window.confirm(`Close ${nameOf(f.path)} without saving?`))
                  ws.close(f.path);
              }}
              className="flex size-5 items-center justify-center rounded hover:bg-accent"
            >
              {f.dirty ? <CircleIcon className="size-2 fill-current group-hover:hidden" /> : null}
              <XIcon className={cn("size-3.5", f.dirty && "hidden group-hover:block")} />
            </button>
          </div>
        ))}
      </div>

      {file?.note && (
        <div className="border-b border-border p-2">
          <Alert
            tone={file.conflict ? "warning" : "error"}
            action={
              file.conflict ? (
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => onReload(file.path)}>
                    Reload
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onOverwrite(file.path)}>
                    Overwrite
                  </Button>
                </div>
              ) : undefined
            }
          >
            {file.note}
          </Alert>
        </div>
      )}

      <div className="relative min-h-0 flex-1">
        <div ref={host} className={cn("absolute inset-0", !hasContent && "invisible")} />
        {!file && (
          <Empty icon={<Code2Icon />} title="Open a file" className="absolute inset-0">
            Pick a file on the left. {mod}S saves, {mod}F finds.
          </Empty>
        )}
        {file?.loading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2Icon className="size-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>

      {file && (
        <div className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border px-3 text-xs text-muted-foreground">
          <span className="truncate font-mono">{file.path}</span>
          <span className="flex shrink-0 items-center gap-3">
            {file.readOnly ? (
              <span>Read-only</span>
            ) : file.dirty ? (
              <span className="text-warning-foreground">Unsaved</span>
            ) : (
              <span>Saved</span>
            )}
            {!file.readOnly && (
              <button
                type="button"
                disabled={!file.dirty}
                onClick={() => onSave(file.path)}
                className="flex items-center gap-1 hover:text-foreground disabled:opacity-50"
              >
                <SaveIcon className="size-3" />
                Save ({mod}S)
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

interface Done {
  refresh: string;
  open?: string;
  moved?: { from: string; to: string | null };
}

function FileActionDialog({
  connectionId,
  serviceId,
  action,
  onClose,
  onDone,
}: {
  connectionId: string;
  serviceId: string;
  action: TreeAction | null;
  onClose(): void;
  onDone(done: Done): void;
}) {
  const [name, setName] = useState("");
  const [last, setLast] = useState<TreeAction | null>(null);
  if (action !== last) {
    setLast(action);
    setName(action?.kind === "rename" ? action.entry.name : "");
  }
  const run = useAction(async () => {
    const client = await daemon(connectionId);
    if (!action) return;
    if (action.kind === "delete") {
      await client.files.remove({ id: serviceId, path: action.entry.path });
      onDone({
        refresh: parentOf(action.entry.path),
        moved: { from: action.entry.path, to: null },
      });
    } else if (action.kind === "rename") {
      const to = [parentOf(action.entry.path), name.trim()].filter(Boolean).join("/");
      await client.files.rename({ id: serviceId, from: action.entry.path, to });
      onDone({ refresh: parentOf(action.entry.path), moved: { from: action.entry.path, to } });
    } else {
      const path = [action.folder, name.trim()].filter(Boolean).join("/");
      await client.files.create({
        id: serviceId,
        path,
        kind: action.kind === "new-file" ? "file" : "directory",
      });
      onDone({ refresh: action.folder, ...(action.kind === "new-file" && { open: path }) });
    }
  });

  if (action?.kind === "delete") {
    return (
      <ConfirmDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title={`Delete ${action.entry.name}?`}
        description={
          action.entry.kind === "directory"
            ? "The folder and everything in it are deleted from the disk. This can't be undone."
            : "The file is deleted from the disk. This can't be undone."
        }
        confirmLabel={run.pending ? "Deleting…" : "Delete"}
        pending={run.pending}
        error={run.error}
        onConfirm={() => void run.run()}
      />
    );
  }
  const title =
    action?.kind === "rename"
      ? `Rename ${action.entry.name}`
      : action?.kind === "new-folder"
        ? "New folder"
        : "New file";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) void run.run();
  };
  return (
    <Dialog
      open={action !== null}
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={
        action && action.kind !== "rename" ? `In ${action.folder || "the app folder"}` : undefined
      }
    >
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Name" description="Use / to create folders on the way, e.g. src/utils.ts">
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="font-mono"
          />
        </Field>
        {run.error && <Alert tone="error">{run.error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim() || run.pending}>
            {action?.kind === "rename" ? "Rename" : "Create"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
