import { FileIcon, SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CommandDialog, Skeleton } from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { cn } from "../../../../lib/cn";

const SKIP = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".output",
  ".turbo",
  ".cache",
  "coverage",
  "__pycache__",
  ".venv",
  "venv",
]);
const MAX_FILES = 5000;

const indexes = new Map<string, Promise<string[]>>();

/** Every file in the app folder (skipping dependencies and build output), cached per app. */
function fileIndex(connectionId: string, serviceId: string): Promise<string[]> {
  let index = indexes.get(serviceId);
  if (!index) {
    index = (async () => {
      const client = await daemon(connectionId);
      const files: string[] = [];
      const queue = [""];
      while (queue.length && files.length < MAX_FILES) {
        const batch = queue.splice(0, 8);
        const listings = await Promise.all(
          batch.map((path) => client.files.list({ id: serviceId, path }).catch(() => null)),
        );
        for (const listing of listings) {
          for (const entry of listing?.entries ?? []) {
            if (entry.kind === "directory") {
              if (!SKIP.has(entry.name)) queue.push(entry.path);
            } else files.push(entry.path);
          }
        }
      }
      return files.sort();
    })();
    index.catch(() => indexes.delete(serviceId));
    indexes.set(serviceId, index);
  }
  return index;
}

export function forgetFileIndex(serviceId: string) {
  indexes.delete(serviceId);
}

/**
 * Fuzzy score: every query character must appear in order. Matches in the file name, at word
 * starts and in a row score higher. Returns null when it doesn't match.
 */
export function fuzzyScore(path: string, query: string): { score: number; hits: number[] } | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return { score: 0, hits: [] };
  const p = path.toLowerCase();
  const nameStart = path.lastIndexOf("/") + 1;
  const hits: number[] = [];
  let score = 0;
  let from = 0;
  for (const ch of q) {
    const at = p.indexOf(ch, from);
    if (at === -1) return null;
    const prev = hits.at(-1);
    if (prev !== undefined && at === prev + 1) score += 5;
    if (at === 0 || "/._-".includes(p[at - 1]!)) score += 4;
    if (at >= nameStart) score += 3;
    score -= Math.min(at - from, 10) * 0.2;
    hits.push(at);
    from = at + 1;
  }
  return { score: score - path.length * 0.01, hits };
}

export function QuickOpen({
  connectionId,
  serviceId,
  open,
  onOpenChange,
  onPick,
}: {
  connectionId: string;
  serviceId: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onPick(path: string): void;
}) {
  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} label="Go to file">
      {open && <Picker connectionId={connectionId} serviceId={serviceId} onPick={onPick} />}
    </CommandDialog>
  );
}

function Picker({
  connectionId,
  serviceId,
  onPick,
}: {
  connectionId: string;
  serviceId: string;
  onPick(path: string): void;
}) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    let cancelled = false;
    void fileIndex(connectionId, serviceId).then((f) => !cancelled && setFiles(f));
    return () => {
      cancelled = true;
    };
  }, [connectionId, serviceId]);

  const results = (files ?? [])
    .flatMap((path) => {
      const match = fuzzyScore(path, query);
      return match ? [{ path, ...match }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 60);
  const current = Math.min(selected, Math.max(results.length - 1, 0));

  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  return (
    <div className="flex flex-col">
      <label className="flex h-11 items-center gap-2.5 border-b border-border px-4">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelected(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelected(Math.min(current + 1, results.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelected(Math.max(current - 1, 0));
            } else if (e.key === "Enter" && results[current]) {
              e.preventDefault();
              onPick(results[current].path);
            }
          }}
          placeholder="Search files by name"
          aria-label="Search files by name"
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </label>
      <ul ref={list} role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
        {files === null &&
          ["w-1/2", "w-2/3", "w-2/5", "w-3/5"].map((w) => (
            <li key={w} aria-hidden="true" className="flex items-center gap-2 px-3 py-2">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className={`h-3.5 ${w}`} />
            </li>
          ))}
        {files !== null && results.length === 0 && (
          <li className="px-3 py-6 text-center text-sm text-muted-foreground">No files match.</li>
        )}
        {results.map((r, i) => {
          const nameStart = r.path.lastIndexOf("/") + 1;
          return (
            <li key={r.path} data-index={i} role="option" aria-selected={i === current}>
              <button
                type="button"
                onMouseMove={() => setSelected(i)}
                onClick={() => onPick(r.path)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start text-sm",
                  i === current && "bg-accent",
                )}
              >
                <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">
                  <Highlighted text={r.path.slice(nameStart)} hits={r.hits} offset={nameStart} />
                </span>
                {nameStart > 0 && (
                  <span className="truncate text-xs text-muted-foreground">
                    <Highlighted text={r.path.slice(0, nameStart - 1)} hits={r.hits} offset={0} />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Highlighted({ text, hits, offset }: { text: string; hits: number[]; offset: number }) {
  const set = new Set(hits.map((h) => h - offset));
  return (
    <>
      {[...text].map((ch, i) =>
        set.has(i) ? (
          <span key={i} className="font-semibold text-primary">
            {ch}
          </span>
        ) : (
          ch
        ),
      )}
    </>
  );
}
