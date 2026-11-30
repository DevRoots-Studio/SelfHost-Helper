import type { FileEntry } from "@selfhost/contracts";
import {
  ChevronRightIcon,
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
import { Suspense } from "react";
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
  return (
    <div role="tree" aria-label="Files" className="py-1 text-[13px]">
      <Suspense fallback={<TreeSkeleton depth={0} />}>
        <Folder {...props} path="" depth={0} />
      </Suspense>
    </div>
  );
}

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
            <ContextMenuItem onClick={() => void navigator.clipboard.writeText(entry.path)}>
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
          aria-expanded={isDir ? open : undefined}
          aria-selected={active}
          onClick={() => (isDir ? onToggle(entry.path) : onOpen(entry.path))}
          className={cn(
            "flex h-6.5 w-full min-w-0 items-center gap-1.5 pe-2 text-start outline-none hover:bg-accent focus-visible:bg-accent",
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
      <Skeleton className="h-3 w-3/4" />
      <Skeleton className="h-3 w-1/2" />
    </div>
  );
}
