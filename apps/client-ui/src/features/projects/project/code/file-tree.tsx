import { toast } from "sonner";
import type { FileEntry } from "@selfhost/contracts";
import {
  ChevronRightIcon,
  CircleIcon,
  CopyIcon,
  FileCodeIcon,
  FileIcon,
  FileJsonIcon,
  FilePlusIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  ImageIcon,
  LockIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";
import { Suspense, useEffect, useRef, type KeyboardEvent } from "react";
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
  Skeleton,
} from "../../../../components/ui";
import { cn } from "../../../../lib/cn";
import { useRemote } from "../../../../lib/state/remote";
import { folderAtom } from "../../atoms";
import type { CodeWorkspaceSnapshot } from "./code-workspace";

export type TreeAction =
  | { kind: "new-file" | "new-folder"; folder: string }
  | { kind: "rename"; entry: FileEntry }
  | { kind: "delete"; entry: FileEntry };

const CODE =
  /\.(m?[jt]sx?|cjs|cts|mts|vue|svelte|astro|py|rb|go|rs|java|php|c|cpp|h|cs|sh|ps1|css|scss|less|html?)$/i;
const IMAGE = /\.(png|jpe?g|gif|svg|webp|ico|avif|bmp)$/i;
const TEXT = /\.(md|mdx|txt|log|ya?ml|toml|ini|env.*|lock)$/i;

function EntryIcon({ entry, open }: { entry: FileEntry; open: boolean }) {
  if (entry.kind === "directory") {
    const Icon = open ? FolderOpenIcon : FolderIcon;
    return <Icon className="size-4 shrink-0 text-sky-500/90 dark:text-sky-400/90" />;
  }
  const n = entry.name;
  if (n.startsWith(".env")) return <LockIcon className="size-4 shrink-0 text-amber-500" />;
  if (/\.json5?$/i.test(n)) return <FileJsonIcon className="size-4 shrink-0 text-amber-500" />;
  if (IMAGE.test(n)) return <ImageIcon className="size-4 shrink-0 text-fuchsia-500" />;
  if (CODE.test(n))
    return <FileCodeIcon className="size-4 shrink-0 text-blue-500 dark:text-blue-400" />;
  if (TEXT.test(n)) return <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />;
  return <FileIcon className="size-4 shrink-0 text-muted-foreground" />;
}

const noisy = (name: string) => name.startsWith(".") || name === "node_modules" || name === "dist";

interface TreeProps {
  connectionId: string;
  serviceId: string;
  snapshot: CodeWorkspaceSnapshot;
  canWrite: boolean;
  onOpen(path: string): void;
  onToggle(path: string): void;
  onAction(action: TreeAction): void;
}

/** The app folder as a tree; folders load one level at a time when opened. */
export function FileTree(props: TreeProps) {
  const tree = useRef<HTMLDivElement>(null);
  const current = useRef<string | null>(null);

  // One Tab stop for the whole tree (roving tabindex). Rows mount with tabIndex -1 as their
  // folders load, so the DOM decides which row is the stop: the last focused one, else the
  // open file, else the first row.
  useEffect(() => {
    const root = tree.current;
    if (!root) return;
    const settle = () => {
      const rows = items(root);
      const stop =
        rows.find((r) => r.dataset.path === current.current) ??
        rows.find((r) => r.getAttribute("aria-selected") === "true") ??
        rows[0];
      for (const r of rows) r.tabIndex = r === stop ? 0 : -1;
    };
    settle();
    const observer = new MutationObserver(settle);
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ["aria-selected"] });
    return () => observer.disconnect();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[role=treeitem]");
    if (!row || !tree.current) return;
    const rows = items(tree.current);
    const i = rows.indexOf(row);
    const dir = row.dataset.dir === "true";
    const open = row.getAttribute("aria-expanded") === "true";
    let next: HTMLElement | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = rows[i + 1];
        break;
      case "ArrowUp":
        next = rows[i - 1];
        break;
      case "Home":
        next = rows[0];
        break;
      case "End":
        next = rows.at(-1);
        break;
      case "ArrowRight":
        if (dir && !open) props.onToggle(row.dataset.path!);
        else if (dir) next = rows[i + 1];
        break;
      case "ArrowLeft":
        if (dir && open) props.onToggle(row.dataset.path!);
        else next = rows.find((r) => r.dataset.path === row.dataset.parent);
        break;
      default:
        if (
          event.key.length === 1 &&
          /\S/.test(event.key) &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const key = event.key.toLowerCase();
          next = [...rows.slice(i + 1), ...rows.slice(0, i)].find((r) =>
            r.dataset.name!.toLowerCase().startsWith(key),
          );
          if (!next) return;
        } else return;
    }
    event.preventDefault();
    next?.focus();
  };

  return (
    <div
      ref={tree}
      role="tree"
      aria-label="Files"
      className="py-1 text-[13px]"
      onKeyDown={onKeyDown}
      onFocus={(e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[role=treeitem]");
        if (!row || !tree.current) return;
        current.current = row.dataset.path ?? null;
        for (const r of items(tree.current)) r.tabIndex = r === row ? 0 : -1;
      }}
    >
      <Suspense fallback={<TreeSkeleton depth={0} />}>
        <Folder {...props} path="" depth={0} />
      </Suspense>
    </div>
  );
}

const items = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>("[role=treeitem]")];

function Folder({ path, depth, ...props }: TreeProps & { path: string; depth: number }) {
  const { entries } = useRemote(folderAtom(`${props.connectionId}:${props.serviceId}:${path}`));
  if (entries.length === 0 && depth === 0) {
    return <p className="px-3 py-4 text-xs text-muted-foreground">This folder is empty.</p>;
  }
  return (
    <>
      {entries.map((entry) => (
        <Entry key={entry.path} entry={entry} depth={depth} {...props} />
      ))}
    </>
  );
}

function Entry({ entry, depth, ...props }: TreeProps & { entry: FileEntry; depth: number }) {
  const { snapshot, canWrite, onOpen, onToggle, onAction } = props;
  const isDir = entry.kind === "directory";
  const open = isDir && snapshot.expanded.has(entry.path);
  const active = snapshot.active === entry.path;
  const unsaved = snapshot.files.some((f) => f.path === entry.path && f.dirty);
  const parent = entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "";

  return (
    <>
      <ContextMenu
        menu={
          <>
            {canWrite && (
              <>
                <ContextMenuItem
                  onClick={() =>
                    onAction({ kind: "new-file", folder: isDir ? entry.path : parent })
                  }
                >
                  <FilePlusIcon />
                  New file
                </ContextMenuItem>
                <ContextMenuItem
                  onClick={() =>
                    onAction({ kind: "new-folder", folder: isDir ? entry.path : parent })
                  }
                >
                  <FolderPlusIcon />
                  New folder
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onClick={() => onAction({ kind: "rename", entry })}>
                  <PencilIcon />
                  Rename
                </ContextMenuItem>
              </>
            )}
            <ContextMenuItem
              onClick={() =>
                // The menu closes on click, so the copy is confirmed where it can be seen.
                navigator.clipboard.writeText(entry.path).then(
                  () => toast.success("Path copied", { description: entry.path }),
                  () => toast.error("Couldn't copy the path", { description: entry.path }),
                )
              }
            >
              <CopyIcon />
              Copy path
            </ContextMenuItem>
            {canWrite && (
              <>
                <ContextMenuSeparator />
                <ContextMenuItem
                  variant="destructive"
                  onClick={() => onAction({ kind: "delete", entry })}
                >
                  <Trash2Icon />
                  Delete
                </ContextMenuItem>
              </>
            )}
          </>
        }
      >
        <button
          type="button"
          role="treeitem"
          tabIndex={-1}
          aria-level={depth + 1}
          aria-expanded={isDir ? open : undefined}
          aria-selected={active}
          data-path={entry.path}
          data-parent={parent}
          data-name={entry.name}
          data-dir={isDir}
          onClick={() => (isDir ? onToggle(entry.path) : onOpen(entry.path))}
          className={cn(
            "flex h-6.5 w-full min-w-0 items-center touch:h-11 touch:gap-2 touch:text-[15px] gap-1.5 pe-2 text-start outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            active && "bg-primary/10 text-foreground hover:bg-primary/12",
            noisy(entry.name) && !active && "opacity-60",
          )}
          style={{ paddingInlineStart: 8 + depth * 12 }}
          title={entry.path}
        >
          <ChevronRightIcon
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 ease-out",
              !isDir && "invisible",
              open && "rotate-90",
            )}
          />
          <EntryIcon entry={entry} open={open} />
          <span className="truncate">{entry.name}</span>
          {unsaved && (
            <CircleIcon
              aria-label="Unsaved"
              className="ms-auto me-3 size-2 shrink-0 fill-current"
            />
          )}
        </button>
      </ContextMenu>
      {open && (
        <Suspense fallback={<TreeSkeleton depth={depth + 1} />}>
          <Folder {...props} path={entry.path} depth={depth + 1} />
        </Suspense>
      )}
    </>
  );
}

function TreeSkeleton({ depth }: { depth: number }) {
  return (
    <div
      className="flex flex-col gap-1.5 py-1.5 pe-3"
      style={{ paddingInlineStart: 28 + depth * 12 }}
    >
      <Skeleton className="h-3.5 w-3/4" />
      <Skeleton className="h-3.5 w-1/2" />
      {depth === 0 && <Skeleton className="h-3.5 w-2/3" />}
    </div>
  );
}
