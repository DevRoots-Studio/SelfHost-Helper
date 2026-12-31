import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  CircleIcon,
  Code2Icon,
  FilePlusIcon,
  FolderPlusIcon,
  ListCollapseIcon,
  PanelLeftIcon,
  RefreshCwIcon,
  SaveIcon,
  SearchIcon,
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
  Kbd,
  Skeleton,
  UnsavedDialog,
  Tooltip,
} from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { cn } from "../../../../lib/cn";
import { errorMessage } from "../../../../lib/errors";
import { useBack } from "../../../../lib/device/back";
import { isMobileApp, usePhone } from "../../../../lib/device/phone";
import { isMac } from "../../../../lib/platform";
import { refresh } from "../../../../lib/state/registry";
import { useRemote } from "../../../../lib/state/remote";
import { useAction } from "../../../../lib/state/use-action";
import { useMe } from "../../../workspace/use-me";
import { folderAtom, projectAtom } from "../../atoms";
import {
  codeWorkspace,
  fromDisk,
  toDisk,
  useCodeWorkspace,
  type CodeWorkspace,
} from "./code-workspace";
import { packageNames } from "./completions";
import { editorExtensions } from "./editor-setup";
import { FileTree, type TreeAction } from "./file-tree";
import { QuickOpen, forgetFileIndex } from "./quick-open";
import { SearchPanel } from "./search-panel";

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const nameOf = (path: string) => path.split("/").pop() ?? path;
const MOD = isMac() ? "⌘" : "Ctrl";

/** Editor shortcuts, shown when no file is open (and in Settings → Shortcuts). */
export const EDITOR_SHORTCUTS: readonly { keys: string[]; label: string }[] = [
  { keys: [MOD, "P"], label: "Go to file" },
  { keys: [MOD, "Shift", "F"], label: "Search in files" },
  { keys: [MOD, "S"], label: "Save" },
  { keys: [MOD, "K", "S"], label: "Save all" },
  { keys: [MOD, "W"], label: "Close tab" },
  { keys: [MOD, "Shift", "T"], label: "Reopen closed tab" },
  { keys: ["Ctrl", "Tab"], label: "Next tab" },
  { keys: ["Alt", "1–9"], label: "Go to tab" },
  { keys: [MOD, "B"], label: "Show or hide files" },
  { keys: [MOD, "N"], label: "New file" },
  { keys: [MOD, "F"], label: "Find" },
  { keys: [MOD, "H"], label: "Replace" },
  { keys: [MOD, "G"], label: "Go to line" },
  { keys: [MOD, "D"], label: "Select next match" },
  { keys: [MOD, "/"], label: "Toggle comment" },
  { keys: ["Alt", "↑ ↓"], label: "Move line" },
  { keys: ["Shift", "Alt", "↑ ↓"], label: "Copy line" },
  { keys: [MOD, "Shift", "K"], label: "Delete line" },
  { keys: [MOD, "Space"], label: "Suggestions" },
];

/** A small code editor for the app's folder (ADR-0036). */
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
  const [quickOpen, setQuickOpen] = useState(false);
  // On a phone the files cover the editor: back from a file is back to them.
  const phone = usePhone();
  useBack(phone && !snapshot.treeVisible, () => ws.toggleTree());
  const searchInput = useRef<HTMLInputElement>(null);
  const openSearch = () => {
    ws.showSidebar("search");
    requestAnimationFrame(() => {
      searchInput.current?.focus();
      searchInput.current?.select();
    });
  };
  const workbench = useRef<HTMLDivElement>(null);
  const narrow = () => (workbench.current?.clientWidth ?? Infinity) < 640;
  const [packages, setPackages] = useState<string[]>([]);
  const folderKey = (path: string) => folderAtom(`${connectionId}:${serviceId}:${path}`);

  useEffect(() => {
    let cancelled = false;
    void daemon(connectionId)
      .then((client) => client.files.read({ id: serviceId, path: "package.json" }))
      .then((file) => !cancelled && setPackages(packageNames(file.content)))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [connectionId, serviceId]);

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
      const { text, eol } = fromDisk(file.content ?? "");
      ws.update(path, {
        loading: false,
        saved: text,
        eol,
        modifiedAt: file.modifiedAt,
        readOnly: !canWrite || file.content === null,
        note,
        state: null,
        dirty: false,
      });
    } catch (error) {
      ws.update(path, { loading: false, note: errorMessage(error), readOnly: true, failed: true });
    }
  };

  /** True when the file is on disk as it is in the editor. */
  const save = async (path: string, force = false): Promise<boolean> => {
    const file = ws.file(path);
    if (!file?.state || file.readOnly) return false;
    const text = file.state.doc.toString();
    try {
      const result = await (
        await daemon(connectionId)
      ).files.write({
        id: serviceId,
        path,
        content: toDisk(text, file.eol),
        ...(!force && { expectedModifiedAt: file.modifiedAt }),
      });
      ws.update(path, {
        saved: text,
        modifiedAt: result.modifiedAt,
        note: null,
        conflict: false,
      });
      ws.edited(path, ws.file(path)!.state!);
      if (path === "package.json") setPackages(packageNames(text));
      return true;
    } catch (error) {
      const conflict = (error as { code?: unknown } | null)?.code === "CONFLICT";
      // W2: what's on disk never replaces what's being typed; the notice offers both.
      ws.update(path, {
        note: conflict ? `${nameOf(path)} changed on disk.` : errorMessage(error),
        conflict,
      });
      return false;
    }
  };

  /** Load the copy on disk. A failure is shown as a failure, never as an empty file (E2). */
  const reload = async (path: string) => {
    ws.update(path, {
      loading: true,
      note: null,
      conflict: false,
      failed: false,
      state: null,
      dirty: false,
    });
    try {
      const file = await (await daemon(connectionId)).files.read({ id: serviceId, path });
      const { text, eol } = fromDisk(file.content ?? "");
      ws.update(path, {
        loading: false,
        saved: text,
        eol,
        modifiedAt: file.modifiedAt,
        readOnly: !canWrite || file.content === null,
        note: file.binary
          ? "This is a binary file, so it can't be shown here."
          : file.tooLarge
            ? "This file is too large to edit here."
            : null,
      });
    } catch (error) {
      ws.update(path, { loading: false, note: errorMessage(error), readOnly: true, failed: true });
    }
  };

  // W1: closing a changed file asks with the unsaved-work dialog, never window.confirm.
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const close = (path: string) => {
    const file = ws.file(path);
    if (!file) return;
    if (file.dirty) setUnsaved(path);
    else ws.close(path);
  };
  const saveAndClose = async () => {
    if (!unsaved) return;
    setClosing(true);
    const ok = await save(unsaved);
    setClosing(false);
    if (ok) ws.close(unsaved);
    setUnsaved(null);
  };

  // VS Code-style shortcuts while the Code tab is open (capture phase, before the app's own).
  const handlers = useRef({ load, save, close, setQuickOpen, setAction, canWrite, openSearch });
  useLayoutEffect(() => {
    handlers.current = { load, save, close, setQuickOpen, setAction, canWrite, openSearch };
  });
  useEffect(() => {
    let chord = false;
    const onKey = (event: KeyboardEvent) => {
      const h = handlers.current;
      const mod = isMac() ? event.metaKey : event.ctrlKey;
      const key = event.key.toLowerCase();
      const stop = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      if (chord) {
        chord = false;
        if (mod && key === "s") {
          stop();
          for (const f of ws.files) if (f.dirty) void h.save(f.path);
          return;
        }
      }
      if (event.ctrlKey && key === "tab") {
        stop();
        ws.cycle(event.shiftKey ? -1 : 1);
      } else if (event.ctrlKey && (key === "pagedown" || key === "pageup")) {
        stop();
        ws.cycle(key === "pagedown" ? 1 : -1);
      } else if (event.altKey && !mod && /^[1-9]$/.test(event.key)) {
        const target = ws.files[Number(event.key) - 1];
        if (target) {
          stop();
          ws.select(target.path);
        }
      } else if (mod && !event.altKey) {
        if (key === "w" && !event.shiftKey) {
          stop();
          if (ws.active) h.close(ws.active);
        } else if (key === "t" && event.shiftKey) {
          stop();
          const path = ws.takeClosed();
          if (path) void h.load(path);
        } else if (key === "p" && !event.shiftKey) {
          stop();
          h.setQuickOpen(true);
        } else if (key === "f" && event.shiftKey) {
          stop();
          h.openSearch();
        } else if (key === "b" && !event.shiftKey) {
          stop();
          ws.toggleTree();
        } else if (key === "n" && !event.shiftKey && h.canWrite) {
          stop();
          h.setAction({ kind: "new-file", folder: ws.active ? parentOf(ws.active) : "" });
        } else if (key === "k" && !event.shiftKey) {
          stop();
          chord = true;
        } else if (key === "s" && !event.shiftKey && ws.active) {
          // The editor handles this when focused; this covers focus in the file tree.
          stop();
          void h.save(ws.active);
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [ws]);

  return (
    <div ref={workbench} className="@container relative flex h-full min-h-0">
      {snapshot.treeVisible && (
        <aside
          className="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar/60 @max-[40rem]:absolute @max-[40rem]:inset-y-0 @max-[40rem]:start-0 @max-[40rem]:z-20 @max-[40rem]:bg-sidebar @max-[40rem]:shadow-xl phone:w-full phone:border-r-0 phone:bg-background phone:shadow-none"
          onKeyDown={(e) => {
            if (e.key === "Escape" && narrow()) ws.toggleTree();
          }}
        >
          <div className="flex h-9 shrink-0 items-center justify-between ps-4 pe-1.5 touch:h-12">
            <div className="flex h-full items-center gap-3" role="group" aria-label="Sidebar">
              {(["files", "search"] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={snapshot.sidebar === view}
                  onClick={() => (view === "search" ? openSearch() : ws.showSidebar("files"))}
                  className="rounded text-xs font-semibold tracking-wider text-muted-foreground uppercase outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:text-foreground touch:h-full touch:px-1"
                >
                  {view === "files" ? "Files" : "Search"}
                </button>
              ))}
            </div>
            <div className={cn("flex items-center", snapshot.sidebar !== "files" && "invisible")}>
              <Tooltip content={`Go to file (${MOD}+P)`}>
                <Button
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label="Go to file"
                  onClick={() => setQuickOpen(true)}
                >
                  <SearchIcon />
                </Button>
              </Tooltip>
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
                  onClick={() => {
                    forgetFileIndex(serviceId);
                    refresh(...[...snapshot.expanded].map(folderKey));
                  }}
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
          {snapshot.sidebar === "search" ? (
            <SearchPanel
              connectionId={connectionId}
              serviceId={serviceId}
              inputRef={searchInput}
              onOpen={(jump) => {
                ws.reveal(jump.path);
                ws.goTo(jump);
                void load(jump.path);
                if (narrow()) ws.toggleTree();
              }}
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-auto pb-(--safe-bottom)">
              <FileTree
                connectionId={connectionId}
                serviceId={serviceId}
                snapshot={snapshot}
                canWrite={canWrite}
                onOpen={(path) => {
                  void load(path);
                  // Under 40rem the tree is a drawer over the editor (P1): opening a file closes it.
                  if (narrow()) ws.toggleTree();
                }}
                onToggle={(path) => ws.toggle(path)}
                onAction={setAction}
              />
            </div>
          )}
        </aside>
      )}
      {/* Behind the files on a phone: not to be reached by a screen reader or a keyboard. */}
      <div className="contents" inert={phone && snapshot.treeVisible}>
        <EditorPane
          ws={ws}
          packages={packages}
          onClose={close}
          onSave={(p) => void save(p)}
          onOverwrite={(p) => void save(p, true)}
          onReload={(p) => void reload(p)}
        />
      </div>
      <UnsavedDialog
        open={unsaved !== null}
        name={unsaved && nameOf(unsaved)}
        pending={closing}
        onSave={() => void saveAndClose()}
        onDiscard={() => {
          if (unsaved) ws.close(unsaved);
          setUnsaved(null);
        }}
        onCancel={() => setUnsaved(null)}
      />
      <QuickOpen
        connectionId={connectionId}
        serviceId={serviceId}
        open={quickOpen}
        onOpenChange={setQuickOpen}
        onPick={(path) => {
          setQuickOpen(false);
          if (snapshot.treeVisible && narrow()) ws.toggleTree();
          ws.reveal(path);
          void load(path);
        }}
      />
      <FileActionDialog
        connectionId={connectionId}
        serviceId={serviceId}
        action={action}
        onClose={() => setAction(null)}
        onDone={(done) => {
          forgetFileIndex(serviceId);
          refresh(folderKey(done.refresh));
          if (done.open) {
            ws.reveal(done.open);
            if (snapshot.treeVisible && narrow()) ws.toggleTree();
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
  packages,
  onClose,
  onSave,
  onOverwrite,
  onReload,
}: {
  ws: CodeWorkspace;
  packages: readonly string[];
  onClose(path: string): void;
  onSave(path: string): void;
  onOverwrite(path: string): void;
  onReload(path: string): void;
}) {
  const { files, active, treeVisible, jump } = useCodeWorkspace(ws);
  const file = files.find((f) => f.path === active);
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saveRef = useRef(onSave);
  const packagesRef = useRef(packages);
  useLayoutEffect(() => {
    saveRef.current = onSave;
    packagesRef.current = packages;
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
  const hasContent =
    !!file && !file.loading && !file.failed && (file.note === null || file.conflict);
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
          packages: packagesRef.current,
          onSave: () => saveRef.current(path),
          onChange: (next) => ws.edited(path, next),
        }),
      });
      ws.edited(path, state);
    }
    v.setState(state);
    // Choosing a tab from the keyboard keeps focus in the tab strip (K2).
    // On a touch screen, focus would open the keyboard over a file that may only be read.
    if (!isMobileApp() && !document.activeElement?.closest("[data-editor-tabs]")) v.focus();
  }, [ws, path, readOnly, loading, hasContent]);

  // A search result: select the match and bring it to the middle, once its file shows.
  useEffect(() => {
    const v = view.current;
    if (!v || !jump || jump.path !== path || !hasContent) return;
    const doc = v.state.doc;
    const line = doc.line(Math.min(Math.max(jump.line, 1), doc.lines));
    const from = line.from + Math.min(jump.column, line.length);
    const to = Math.min(from + jump.length, line.to);
    v.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: "center" }),
    });
    if (!isMobileApp()) v.focus();
    ws.jumped();
  }, [ws, jump, path, hasContent]);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-stretch border-b border-border touch:h-12">
        {!treeVisible && (
          <Tooltip content={`Show files (${MOD}+B)`}>
            <button
              type="button"
              aria-label="Show files"
              onClick={() => ws.toggleTree()}
              className="flex w-9 shrink-0 items-center justify-center border-r touch:w-12 border-border text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <PanelLeftIcon className="size-4" />
            </button>
          </Tooltip>
        )}
        <div
          role="tablist"
          aria-label="Open files"
          data-editor-tabs
          className="flex min-w-0 flex-1 items-stretch overflow-x-auto"
          onKeyDown={(event) => {
            const strip = event.currentTarget;
            const i = files.findIndex((f) => f.path === active);
            const target = {
              ArrowLeft: files[i - 1],
              ArrowRight: files[i + 1],
              Home: files[0],
              End: files.at(-1),
            }[event.key];
            const focusTab = (path: string | undefined) =>
              requestAnimationFrame(() =>
                strip.querySelector<HTMLElement>(`[data-tab="${CSS.escape(path ?? "")}"]`)?.focus(),
              );
            if (target) {
              event.preventDefault();
              ws.select(target.path);
              focusTab(target.path);
            } else if (event.key === "Delete" && active) {
              event.preventDefault();
              onClose(active);
              requestAnimationFrame(() =>
                strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus(),
              );
            }
          }}
        >
          {files.map((f) => (
            <div
              key={f.path}
              onAuxClick={(e) => e.button === 1 && onClose(f.path)}
              className={cn(
                "group relative flex shrink-0 items-center gap-1.5 border-r border-border ps-3 pe-1.5 text-[13px]",
                f.path === active
                  ? "text-foreground after:absolute after:inset-x-0 after:top-0 after:h-px after:bg-primary"
                  : "bg-muted/30 text-muted-foreground hover:text-foreground",
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={f.path === active}
                tabIndex={f.path === active ? 0 : -1}
                data-tab={f.path}
                className="max-w-48 truncate rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring touch:h-full touch:text-sm"
                title={f.path}
                onClick={() => ws.select(f.path)}
              >
                {nameOf(f.path)}
                {f.dirty && <span className="sr-only">, unsaved</span>}
              </button>
              <button
                type="button"
                aria-label={`Close ${nameOf(f.path)}`}
                tabIndex={-1}
                onClick={() => onClose(f.path)}
                className="flex size-5 items-center justify-center rounded outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring touch:size-9"
              >
                {f.dirty ? (
                  <CircleIcon
                    aria-hidden="true"
                    className="size-2 fill-current group-hover:hidden"
                  />
                ) : null}
                <XIcon className={cn("size-3.5", f.dirty && "hidden group-hover:block")} />
              </button>
            </div>
          ))}
        </div>
      </div>

      {file?.note && (
        <div className="border-b border-border p-2">
          <Alert
            tone={file.conflict ? "warning" : "error"}
            action={
              file.conflict ? (
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" onClick={() => onOverwrite(file.path)}>
                    Keep my version
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => onReload(file.path)}>
                    Load theirs (drops your changes)
                  </Button>
                </div>
              ) : file.failed ? (
                <Button size="sm" variant="outline" onClick={() => onReload(file.path)}>
                  Try again
                </Button>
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
          <div className="absolute inset-0 overflow-auto">
            <Empty icon={<Code2Icon />} title="Open a file">
              <div className="mt-3 grid touch:hidden grid-cols-[auto_auto] gap-x-6 gap-y-1.5 text-start text-xs">
                {EDITOR_SHORTCUTS.slice(0, 8).map((s) => (
                  <div key={s.label} className="contents">
                    <span className="text-muted-foreground">{s.label}</span>
                    <span className="flex gap-1">
                      {s.keys.map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </Empty>
          </div>
        )}
        {file?.loading && (
          <div
            aria-hidden="true"
            className="absolute inset-0 flex flex-col gap-2.5 bg-background p-4"
          >
            {["w-1/3", "w-1/2", "w-2/5", "w-3/5", "w-1/4", "w-1/2", "w-1/3"].map((w, i) => (
              <Skeleton key={i} className={`h-3.5 ${w}`} />
            ))}
          </div>
        )}
      </div>

      {file && (
        <div className="flex h-7 shrink-0 items-center justify-between gap-3 border-t border-border px-3 text-xs text-muted-foreground touch:h-auto touch:pt-1 touch:pb-[calc(0.25rem+var(--safe-bottom))]">
          <span className="truncate font-mono">{file.path}</span>
          <span className="flex shrink-0 items-center gap-3">
            <span>{file.eol === "\r\n" ? "CRLF" : "LF"}</span>
            {file.failed ? (
              <span className="text-destructive-foreground">Couldn't load</span>
            ) : file.loading ? (
              <span>Loading…</span>
            ) : file.readOnly ? (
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
                className="flex items-center gap-1 hover:text-foreground disabled:opacity-50 touch:h-9 touch:rounded-lg touch:bg-primary touch:px-3 touch:text-sm touch:text-primary-foreground"
              >
                <SaveIcon className="size-3" />
                Save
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
        confirmLabel="Delete"
        pendingLabel="Deleting…"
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
