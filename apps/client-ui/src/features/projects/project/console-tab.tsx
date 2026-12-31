import { useAtomValue } from "@effect/atom-react";
import type { TerminalSession } from "@selfhost/contracts";
import {
  ArrowDownIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  DownloadIcon,
  EraserIcon,
  LockIcon,
  SearchIcon,
  SquareIcon,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Button,
  Input,
  Menu,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  SegmentedControl,
  Tooltip,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { ansiCss, hasAnsi, parseAnsi } from "../../../lib/ansi";
import { cn } from "../../../lib/cn";
import { errorMessage } from "../../../lib/errors";
import { shouldFollow } from "../../../lib/follow";
import { isMac } from "../../../lib/platform";
import { useRemote } from "../../../lib/state/remote";
import { isMobileApp } from "../../../lib/device/phone";
import { saveFile } from "../../../lib/device/save-file";
import { useMe } from "../../workspace/use-me";
import { logTailAtom, projectAtom, terminalAtom } from "../atoms";
import {
  applyFilter,
  findAll,
  mergeStreams,
  splitByRanges,
  type Entry,
  type Filter,
} from "./console/stream";
import {
  collectLogs,
  logFileName,
  rangeStart,
  type LogFormat,
  type LogRange,
} from "./console/download";

const time = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const STREAM: Record<string, string> = {
  stdout: "text-neutral-200",
  stderr: "text-red-400",
  system: "text-neutral-500 italic",
  stdin: "text-sky-300",
};

/** Commands typed here, newest last, per app (kept for this session). */
const history = new Map<string, string[]>();

/**
 * The app console: one stream of what the app prints and what commands run at the prompt print
 * (in the app's folder, with its settings and runtime), filterable by source or to errors, with
 * find. While a command runs, what you type goes to it.
 */
export function ConsoleTab({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  const [filter, setFilter] = useState<Filter>("all");
  if (!service) return null;
  return (
    <div className="flex h-full flex-col">
      <ConsoleBody
        connectionId={connectionId}
        serviceId={service.id}
        serviceName={service.name}
        filter={filter}
        onFilter={setFilter}
      />
    </div>
  );
}

function ConsoleBody({
  connectionId,
  serviceId,
  serviceName,
  filter,
  onFilter,
}: {
  connectionId: string;
  serviceId: string;
  serviceName: string;
  filter: Filter;
  onFilter(filter: Filter): void;
}) {
  const { can } = useMe(connectionId);
  const allowed = can("TERMINAL_OPEN");
  const feed = useAtomValue(terminalAtom(`${connectionId}:${serviceId}`));
  const tail = useAtomValue(logTailAtom(`${connectionId}:${serviceId}`));
  const entries = useMemo(() => mergeStreams(tail.lines, feed.lines), [tail.lines, feed.lines]);
  const errors = useMemo(() => entries.filter((e) => e.stream === "stderr").length, [entries]);
  const shown = useMemo(() => applyFilter(entries, filter), [entries, filter]);
  const [query, setQuery] = useState("");
  const find = useRef<HTMLInputElement>(null);
  // Matches per shown line, numbered across the stream; the current one starts at the newest.
  const matches = useMemo(
    () => shown.map((e) => (query ? findAll(plainText(e.text), query) : [])),
    [shown, query],
  );
  const total = useMemo(() => matches.reduce((n, m) => n + m.length, 0), [matches]);
  const [current, setCurrent] = useState(0);
  // A new search (or filter) starts at the newest match; new lines arriving keep your place.
  useEffect(() => setCurrent(Math.max(0, total - 1)), [query, filter]);
  const step = (by: number) => total > 0 && setCurrent((c) => (c + by + total) % total);
  const running = feed.sessions.filter((s) => s.state === "running");
  const finished = feed.sessions
    .filter((s) => s.state !== "running")
    .reduce<TerminalSession | undefined>(
      (last, s) => (!last || (s.finishedAt ?? 0) > (last.finishedAt ?? 0) ? s : last),
      undefined,
    );
  const active = running.at(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const download = async (range: LogRange, format: LogFormat) => {
    setError(null);
    setDownloading(true);
    try {
      const client = await daemon(connectionId);
      const since = rangeStart(range, Date.now());
      const blob = await collectLogs((cursor) =>
        client.services.exportLogs({
          id: serviceId,
          format,
          ...(since !== undefined && { since }),
          ...(cursor !== undefined && { cursor }),
        }),
      );
      await saveFile(blob, logFileName(serviceName, format, new Date()));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  const run = async (command: string) => {
    setError(null);
    setBusy(true);
    try {
      const client = await daemon(connectionId);
      if (active) await client.terminal.input({ sessionId: active.id, data: command });
      else await client.terminal.run({ id: serviceId, command });
      // Its output must be visible: only the app's output (or only errors) would hide it.
      if (filter === "app" || filter === "errors") onFilter("all");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const kill = async (session: TerminalSession) => {
    try {
      await (await daemon(connectionId)).terminal.kill({ sessionId: session.id });
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const clear = async () => {
    try {
      await (await daemon(connectionId)).terminal.clear({ id: serviceId });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <div
      className="contents"
      onKeyDown={(e) => {
        // Find, as in a browser, while anywhere in the console.
        if (e.key.toLowerCase() === "f" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
          e.preventDefault();
          find.current?.focus();
          find.current?.select();
        }
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-6 py-2.5 phone:px-4">
        <SegmentedControl<Filter>
          aria-label="Show"
          value={filter}
          onValueChange={onFilter}
          options={[
            { value: "all", label: "All" },
            { value: "app", label: "App" },
            {
              value: "commands",
              label: running.length > 0 ? `Commands · ${running.length} running` : "Commands",
            },
            {
              value: "errors",
              label: errors > 0 ? `Errors · ${errors.toLocaleString()}` : "Errors",
            },
          ]}
        />
        <div className="flex items-center gap-1.5 phone:w-full phone:flex-wrap">
          {active && (
            <Button variant="outline" size="sm" onClick={() => void kill(active)}>
              <SquareIcon />
              Stop command
            </Button>
          )}
          {feed.sessions.length > 0 && (
            <Tooltip content="Clear finished commands">
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label="Clear finished commands"
                onClick={() => void clear()}
              >
                <EraserIcon />
              </Button>
            </Tooltip>
          )}
          {can("LOGS_VIEW") && <DownloadMenu busy={downloading} onDownload={download} />}
          <FindBox
            inputRef={find}
            query={query}
            onQuery={setQuery}
            total={total}
            current={current}
            onStep={step}
          />
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border bg-neutral-950 dark:border-white/8">
        <Stream
          entries={shown}
          filter={filter}
          matches={matches}
          current={query && total > 0 ? current : null}
          error={tail.error !== null ? errorMessage(tail.error) : null}
        />
        {/* O2: the log isn't a live region; how a command ended is said here, once. */}
        <p role="status" className="sr-only">
          {finished ? ended(finished) : ""}
        </p>
        <Prompt
          serviceId={serviceId}
          allowed={allowed}
          busy={busy}
          active={active}
          error={error ?? (feed.error ? errorMessage(feed.error) : null)}
          onSubmit={run}
          onInterrupt={active ? () => void kill(active) : undefined}
        />
      </div>
    </div>
  );
}

/** Scroll box that sticks to the bottom unless the user scrolled up. */
/** How a command ended, for the status region. */
function ended(session: TerminalSession): string {
  if (session.state === "killed") return `${session.command} was stopped`;
  if (session.state === "failed") return `${session.command} couldn't run`;
  return `${session.command} exited with code ${session.exitCode ?? "unknown"}`;
}

function FollowBox({
  children,
  deps,
  empty,
  emptyText,
  hold = false,
}: {
  children: ReactNode;
  deps: unknown;
  empty: boolean;
  /** Don't pull to the bottom (while finding: the current match is what's in view). */
  hold?: boolean;
  /** E3: what will show up here, not just "nothing yet". */
  emptyText: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const last = useRef({ top: 0, height: 0, client: 0 });
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  followRef.current = follow && !hold;
  const pin = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    last.current = { top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight };
  };
  useLayoutEffect(() => {
    if (follow && !hold) pin();
  }, [deps, follow, hold]);
  // Lines can change height after they're added (late layout, wrapping, resize): stay pinned.
  useEffect(() => {
    const target = content.current;
    const el = box.current;
    if (!target || !el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (followRef.current) pin();
    });
    observer.observe(target);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div
        ref={box}
        role="log"
        aria-label="Output"
        tabIndex={0}
        // Leaving the bottom on purpose stops following at once, even while output streams in
        // (then the size changes between scroll events and onScroll alone can't tell).
        onWheel={(e) => {
          if (e.deltaY < 0) setFollow(false);
        }}
        onKeyDown={(e) => {
          if (["ArrowUp", "PageUp", "Home"].includes(e.key)) setFollow(false);
        }}
        onPointerDown={(e) => {
          // The scrollbar: a press past the content box's right edge.
          const el = e.currentTarget;
          if (e.nativeEvent.offsetX > el.clientWidth) setFollow(false);
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          const next = { top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight };
          const prev = last.current;
          last.current = next;
          setFollow((f) => shouldFollow(prev, next, f));
        }}
        className="min-h-0 flex-1 overflow-auto px-4 py-3 font-mono text-(length:--code-font-size) leading-5 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div ref={content}>
          {empty ? <p className="font-sans text-sm text-neutral-400">{emptyText}</p> : children}
        </div>
      </div>
      {(!follow || hold) && (
        <Button
          size="sm"
          variant="secondary"
          className="absolute right-4 bottom-16 shadow-md"
          onClick={() => {
            setFollow(true);
            pin();
          }}
        >
          <ArrowDownIcon />
          Jump to latest
        </Button>
      )}
    </>
  );
}

/** Output text with its terminal colors (lib/ansi). */
function AnsiText({ text }: { text: string }) {
  if (!hasAnsi(text)) return <span>{text}</span>;
  const { segments } = parseAnsi(text);
  return (
    <span>
      {segments.map((seg, i) => (
        <span key={i} style={ansiCss(seg.style)}>
          {seg.text}
        </span>
      ))}
    </span>
  );
}

/** The text of a line without its terminal colour codes, as find sees it. */
function plainText(text: string): string {
  return hasAnsi(text)
    ? parseAnsi(text)
        .segments.map((seg) => seg.text)
        .join("")
    : text;
}

/** A line's text with its finds marked; marked lines lose their colours, not their words. */
function Marked({
  text,
  ranges,
  first,
  current,
}: {
  text: string;
  ranges: readonly [number, number][];
  /** The stream-wide number of this line's first match. */
  first: number;
  current: number | null;
}) {
  const plain = plainText(text);
  return (
    <span>
      {splitByRanges(plain, ranges).map((part, i) =>
        part.match === null ? (
          <span key={i}>{part.text}</span>
        ) : (
          <mark
            key={i}
            data-match={first + part.match}
            className={cn(
              "rounded-[3px] text-inherit",
              first + part.match === current
                ? "bg-amber-400/80 text-neutral-950 outline outline-amber-300"
                : "bg-amber-400/25",
            )}
          >
            {part.text}
          </mark>
        ),
      )}
    </span>
  );
}

function Line({
  entry,
  ranges,
  first,
  current,
}: {
  entry: Entry;
  ranges: readonly [number, number][];
  first: number;
  current: number | null;
}) {
  const { ts, stream, text, source } = entry;
  const error = stream === "stderr";
  return (
    <div
      className={cn(
        "flex gap-3 break-all whitespace-pre-wrap [contain-intrinsic-size:auto_1.25rem] [content-visibility:auto]",
        STREAM[stream],
        (error || source === "command") && "-mx-4 px-4",
        error && "bg-red-500/8",
        // Lines from commands run at the prompt carry a lane, so they read apart from the app's.
        // Drawn inside the line: content-visibility clips anything painted outside it.
        source === "command" && "shadow-[inset_2px_0_0_--theme(--color-sky-400/45%)]",
      )}
    >
      <span className="shrink-0 text-neutral-600 tabular-nums select-none">{time.format(ts)}</span>
      {/* O1: error output is marked by more than its colour. */}
      <span
        aria-hidden="true"
        className="-ms-1.5 w-2 shrink-0 text-center text-red-400 select-none"
      >
        {error ? "!" : ""}
      </span>
      {error && <span className="sr-only">error output: </span>}
      {stream === "stdin" && <span className="-me-2 text-neutral-500 select-none">❯ </span>}
      {ranges.length > 0 ? (
        <Marked text={text} ranges={ranges} first={first} current={current} />
      ) : stream === "stdin" ? (
        <span>{text}</span>
      ) : (
        <AnsiText text={text} />
      )}
    </div>
  );
}

const EMPTY: Record<Filter, string> = {
  all: "Your app's output and the commands you run show up here. Try npm install.",
  app: "The app's output shows up here when it starts.",
  commands: "Commands you run show up here. Try npm install.",
  errors: "No errors. What the app or a command writes as errors shows up here.",
};

function Stream({
  entries,
  filter,
  matches,
  current,
  error,
}: {
  entries: readonly Entry[];
  filter: Filter;
  matches: readonly [number, number][][];
  current: number | null;
  error: string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Bring the current find into view (and keep it there while lines arrive).
  useLayoutEffect(() => {
    if (current === null) return;
    box.current
      ?.querySelector(`[data-match="${current}"]`)
      ?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [current, matches]);
  let numbered = 0;
  return (
    <div ref={box} className="contents">
      <FollowBox
        deps={entries}
        empty={entries.length === 0 && error === null}
        emptyText={EMPTY[filter]}
        hold={current !== null}
      >
        {error !== null && <p className="text-red-400">{error}</p>}
        {entries.map((entry, i) => {
          const ranges = matches[i] ?? [];
          const first = numbered;
          numbered += ranges.length;
          return (
            <Line key={entry.key} entry={entry} ranges={ranges} first={first} current={current} />
          );
        })}
      </FollowBox>
    </div>
  );
}

const RANGES: { range: LogRange; label: string }[] = [
  { range: "hour", label: "Last hour" },
  { range: "day", label: "Last 24 hours" },
  { range: "all", label: "Everything kept" },
];

/** Download the app's logs (what's kept on disk, not just what's on screen) as a file. */
function DownloadMenu({
  busy,
  onDownload,
}: {
  busy: boolean;
  onDownload(range: LogRange, format: LogFormat): void;
}) {
  return (
    <Menu>
      <Tooltip content="Download logs">
        <MenuTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Download logs"
              disabled={busy}
            />
          }
        >
          <DownloadIcon />
        </MenuTrigger>
      </Tooltip>
      <MenuPopup align="end">
        <MenuLabel>Download as text</MenuLabel>
        {RANGES.map(({ range, label }) => (
          <MenuItem key={range} onClick={() => onDownload(range, "text")}>
            {label}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuLabel>Download as NDJSON</MenuLabel>
        {RANGES.map(({ range, label }) => (
          <MenuItem key={range} onClick={() => onDownload(range, "ndjson")}>
            {label}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function FindBox({
  inputRef,
  query,
  onQuery,
  total,
  current,
  onStep,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  onQuery(query: string): void;
  total: number;
  current: number;
  onStep(by: number): void;
}) {
  return (
    <div className="flex items-center gap-1 phone:-order-1 phone:min-w-0 phone:flex-1">
      <Input
        ref={inputRef}
        size="sm"
        className="w-52 phone:w-full"
        start={<SearchIcon />}
        aria-label="Find in the console"
        placeholder={isMobileApp() ? "Find" : `Find  ${isMac() ? "⌘" : "Ctrl+"}F`}
        value={query}
        onChange={(e) => onQuery(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape" && query) {
            e.preventDefault();
            onQuery("");
          }
        }}
        end={
          query ? (
            <span className="pe-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {total === 0 ? "No matches" : `${current + 1} of ${total.toLocaleString()}`}
            </span>
          ) : undefined
        }
      />
      {query && (
        <>
          <Tooltip content="Previous match (Shift+Enter)">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Previous match"
              disabled={total === 0}
              onClick={() => onStep(-1)}
            >
              <ChevronUpIcon />
            </Button>
          </Tooltip>
          <Tooltip content="Next match (Enter)">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Next match"
              disabled={total === 0}
              onClick={() => onStep(1)}
            >
              <ChevronDownIcon />
            </Button>
          </Tooltip>
        </>
      )}
      {/* The count, said once it settles, for screen readers. */}
      <span role="status" className="sr-only">
        {query ? (total === 0 ? "No matches" : `${total} matches`) : ""}
      </span>
    </div>
  );
}

function Prompt({
  serviceId,
  allowed,
  busy,
  active,
  error,
  onSubmit,
  onInterrupt,
}: {
  serviceId: string;
  allowed: boolean;
  busy: boolean;
  active: TerminalSession | undefined;
  error: string | null;
  onSubmit(command: string): Promise<void>;
  onInterrupt?: () => void;
}) {
  const [value, setValue] = useState("");
  const [index, setIndex] = useState<number | null>(null);
  const past = history.get(serviceId) ?? [];

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const command = value;
      if (!command.trim() && !active) return;
      if (!active)
        history.set(serviceId, [...past.filter((c) => c !== command), command].slice(-100));
      setValue("");
      setIndex(null);
      void onSubmit(command);
    } else if (event.key === "ArrowUp" && past.length > 0) {
      event.preventDefault();
      const next = index === null ? past.length - 1 : Math.max(0, index - 1);
      setIndex(next);
      setValue(past[next] ?? "");
    } else if (event.key === "ArrowDown" && index !== null) {
      event.preventDefault();
      const next = index + 1;
      setIndex(next >= past.length ? null : next);
      setValue(next >= past.length ? "" : (past[next] ?? ""));
    } else if (event.key === "c" && event.ctrlKey && onInterrupt) {
      const selection = window.getSelection()?.toString();
      if (!selection) {
        event.preventDefault();
        onInterrupt();
      }
    } else if (event.key === "l" && event.ctrlKey) {
      event.preventDefault();
    }
  };

  if (!allowed) {
    return (
      <div className="flex items-center gap-2 border-t border-white/8 px-4 py-2.5 text-xs text-neutral-500 touch:pb-safe">
        <LockIcon className="size-3.5" />
        Running commands needs the “Use the console” permission.
      </div>
    );
  }
  return (
    <div className="border-t border-white/8 pb-(--safe-bottom)">
      {error && <div className="px-4 pt-2 text-xs text-red-400">{error}</div>}
      {/* K1: the prompt is a bare input in the terminal style, so its row shows the ring. */}
      <label className="flex items-center gap-2 px-4 py-2.5 touch:py-3.5 font-mono text-(length:--code-font-size) has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset">
        {/* I1: the mode stays said in words while typing, not only by the chevron's colour. */}
        {active && (
          <span
            title={active.command}
            className="max-w-48 shrink-0 truncate rounded bg-amber-400/15 px-1.5 py-0.5 font-sans text-xs text-amber-300"
          >
            Typing into {active.command}
          </span>
        )}
        <ChevronRightIcon
          className={cn("size-4 shrink-0", active ? "text-amber-400" : "text-sky-400")}
        />
        <input
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setIndex(null);
          }}
          onKeyDown={onKeyDown}
          disabled={busy}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          enterKeyHint="send"
          aria-label={active ? `Type into ${active.command}` : "Run a command"}
          placeholder={
            active
              ? isMobileApp()
                ? "Type an answer"
                : `Typing into “${active.command}” · Enter to send · ${isMac() ? "⌃" : "Ctrl+"}C to stop`
              : isMobileApp()
                ? "Run a command, e.g. npm install"
                : "Run a command in the app folder, e.g. npm install"
          }
          className="min-w-0 flex-1 bg-transparent text-neutral-100 caret-sky-400 outline-none placeholder:text-neutral-600"
        />
      </label>
    </div>
  );
}
