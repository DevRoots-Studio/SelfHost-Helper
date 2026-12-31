import type { SearchMatch, SearchResult } from "@selfhost/contracts";
import {
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EllipsisIcon,
  RegexIcon,
  WholeWordIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Input, Tooltip } from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { cn } from "../../../../lib/cn";
import { count } from "../../../../lib/count";
import { errorMessage } from "../../../../lib/errors";
import { splitByRanges } from "../console/stream";
import type { Jump } from "./code-workspace";

interface Options {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string;
  exclude: string;
}

/** The last search per app, kept while switching tabs (like the open files). */
const remembered = new Map<string, { query: string; options: Options }>();

/**
 * Search in files (16-v0-feature-parity "Search"): the engine searches the app folder with
 * ripgrep; results are grouped by file and open the file at the match.
 */
export function SearchPanel({
  connectionId,
  serviceId,
  inputRef,
  onOpen,
}: {
  connectionId: string;
  serviceId: string;
  inputRef: RefObject<HTMLInputElement | null>;
  onOpen(jump: Jump): void;
}) {
  const saved = remembered.get(serviceId);
  const [query, setQuery] = useState(saved?.query ?? "");
  const [options, setOptions] = useState<Options>(
    saved?.options ?? {
      caseSensitive: false,
      wholeWord: false,
      regex: false,
      include: "",
      exclude: "",
    },
  );
  const [globs, setGlobs] = useState(!!(saved?.options.include || saved?.options.exclude));
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const run = useRef(0);

  const search = async () => {
    const q = query.trim() ? query : "";
    remembered.set(serviceId, { query, options });
    const mine = ++run.current;
    if (!q) {
      setResult(null);
      setError(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    try {
      const found = await (
        await daemon(connectionId)
      ).files.search({ id: serviceId, query: q, ...options });
      if (mine !== run.current) return; // a newer search started meanwhile
      setResult(found);
      setError(null);
      setFolded(new Set());
    } catch (e) {
      if (mine !== run.current) return;
      setError(errorMessage(e));
      setResult(null);
    } finally {
      if (mine === run.current) setBusy(false);
    }
  };
  // Searches a moment after typing stops, and at once when an option changes.
  const searchRef = useRef(search);
  searchRef.current = search;
  useEffect(() => {
    const timer = setTimeout(() => void searchRef.current(), 300);
    return () => clearTimeout(timer);
  }, [query, options]);

  const groups = useMemo(() => {
    const byFile = new Map<string, SearchMatch[]>();
    for (const m of result?.matches ?? []) byFile.set(m.path, [...(byFile.get(m.path) ?? []), m]);
    return [...byFile];
  }, [result]);
  const toggle = (key: keyof Options) =>
    setOptions((o) => ({ ...o, [key]: !o[key as "regex"] }) as Options);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2">
        <Input
          ref={inputRef}
          size="sm"
          aria-label="Search in files"
          placeholder="Search"
          value={query}
          spellCheck={false}
          autoComplete="off"
          className="font-mono"
          onChange={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
          end={
            <span className="flex items-center gap-0.5 pe-0.5">
              <OptionToggle
                label="Match case"
                pressed={options.caseSensitive}
                onToggle={() => toggle("caseSensitive")}
              >
                <CaseSensitiveIcon />
              </OptionToggle>
              <OptionToggle
                label="Whole word"
                pressed={options.wholeWord}
                onToggle={() => toggle("wholeWord")}
              >
                <WholeWordIcon />
              </OptionToggle>
              <OptionToggle
                label="Regular expression"
                pressed={options.regex}
                onToggle={() => toggle("regex")}
              >
                <RegexIcon />
              </OptionToggle>
            </span>
          }
        />
        <button
          type="button"
          aria-expanded={globs}
          onClick={() => setGlobs((g) => !g)}
          className="flex w-fit items-center gap-1 rounded px-1 touch:h-9 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <EllipsisIcon className="size-3.5" />
          Files to include or exclude
        </button>
        {globs && (
          <>
            <Input
              size="sm"
              aria-label="Files to include"
              placeholder="Include, e.g. src/**, *.ts"
              value={options.include}
              spellCheck={false}
              className="font-mono"
              onChange={(e) => setOptions({ ...options, include: e.currentTarget.value })}
            />
            <Input
              size="sm"
              aria-label="Files to exclude"
              placeholder="Exclude, e.g. *.test.ts"
              value={options.exclude}
              spellCheck={false}
              className="font-mono"
              onChange={(e) => setOptions({ ...options, exclude: e.currentTarget.value })}
            />
          </>
        )}
        {/* Always one line, so the results below don't move as it changes. */}
        <p role="status" className="min-h-4 truncate px-1 text-xs text-muted-foreground">
          {error ? (
            <span className="text-destructive-foreground">{error}</span>
          ) : busy ? (
            "Searching…"
          ) : result ? (
            result.matches.length === 0 ? (
              "No results"
            ) : (
              `${count(result.matches.length, "result", "results")} in ${count(groups.length, "file", "files")}${
                result.truncated ? ", the first ones" : ""
              }`
            )
          ) : (
            ""
          )}
        </p>
      </div>
      <div
        className="min-h-0 flex-1 overflow-auto pb-[calc(0.5rem+var(--safe-bottom))]"
        aria-busy={busy}
      >
        {groups.map(([file, matches]) => {
          const open = !folded.has(file);
          const slash = file.lastIndexOf("/");
          return (
            <div key={file}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() =>
                  setFolded((f) => {
                    const next = new Set(f);
                    if (next.has(file)) next.delete(file);
                    else next.add(file);
                    return next;
                  })
                }
                className="flex h-6 w-full items-center gap-1 px-2 touch:h-11 touch:text-sm text-start text-[13px] outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                title={file}
              >
                {open ? (
                  <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="shrink-0 font-medium">{file.slice(slash + 1)}</span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">
                  {slash > 0 ? file.slice(0, slash) : ""}
                </span>
                <span className="ms-auto shrink-0 rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
                  {matches.length}
                </span>
              </button>
              {open &&
                matches.map((m) => (
                  <button
                    key={`${m.line}:${m.column}`}
                    type="button"
                    onClick={() =>
                      onOpen({ path: m.path, line: m.line, column: m.column, length: m.length })
                    }
                    className="flex h-6 w-full items-center gap-2 ps-7 touch:h-10 pe-2 text-start font-mono text-xs outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    aria-label={`${m.path} line ${m.line}: ${m.preview.trim()}`}
                  >
                    <span className="w-8 shrink-0 text-end text-muted-foreground tabular-nums">
                      {m.line}
                    </span>
                    <span className="min-w-0 truncate whitespace-pre">
                      {splitByRanges(...nearMatch(m.preview, m.ranges)).map((part, i) =>
                        part.match === null ? (
                          <span key={i}>{part.text}</span>
                        ) : (
                          <mark key={i} className="rounded-[2px] bg-amber-400/30 text-inherit">
                            {part.text}
                          </mark>
                        ),
                      )}
                    </span>
                  </button>
                ))}
            </div>
          );
        })}
        {result?.engine === "builtin" && result.matches.length > 0 && (
          <p className="px-3 pt-2 text-xs text-muted-foreground">
            Searched without ripgrep, so .gitignore isn&apos;t followed and big folders are slower.
          </p>
        )}
      </div>
    </div>
  );
}

/** Context kept before the first match; the narrow panel would otherwise cut the match off. */
const LEAD = 10;

/** The line starting a little before its first match (with "…"), ranges moved with it. */
export function nearMatch(
  preview: string,
  ranges: readonly [number, number][],
): [string, [number, number][]] {
  const text = preview.trimStart();
  const trimmed = preview.length - text.length;
  const first = (ranges[0]?.[0] ?? 0) - trimmed;
  const start = first > LEAD ? first - LEAD : 0;
  const lead = start > 0 ? "…" : "";
  const shift = trimmed + start - lead.length;
  return [
    lead + text.slice(start),
    ranges.map(([a, b]) => [Math.max(a - shift, lead.length), b - shift] as [number, number]),
  ];
}

function OptionToggle({
  label,
  pressed,
  onToggle,
  children,
}: {
  label: string;
  pressed: boolean;
  onToggle(): void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onToggle}
        className={cn(
          "flex size-5 touch:size-9 touch:rounded-lg items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5",
          pressed && "bg-primary/15 text-foreground ring-1 ring-primary/40",
        )}
      >
        {children}
      </button>
    </Tooltip>
  );
}
