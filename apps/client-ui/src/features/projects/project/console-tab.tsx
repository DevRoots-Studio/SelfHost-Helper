import { useAtomValue } from "@effect/atom-react";
import type { LogLine, TerminalLine, TerminalSession } from "@selfhost/contracts";
import { ArrowDownIcon, ChevronRightIcon, EraserIcon, LockIcon, SquareIcon } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Button, SegmentedControl, Tooltip } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { ansiCss, hasAnsi, parseAnsi } from "../../../lib/ansi";
import { cn } from "../../../lib/cn";
import { errorMessage } from "../../../lib/errors";
import { shouldFollow } from "../../../lib/follow";
import { isMac } from "../../../lib/platform";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { logTailAtom, projectAtom, terminalAtom } from "../atoms";

type View = "output" | "commands";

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
 * The app console: what the app prints, and a prompt that runs commands in its folder (with its
 * settings and runtime). While a command runs, what you type goes to it.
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
  const [view, setView] = useState<View>("output");
  if (!service) return null;
  return (
    <div className="flex h-full flex-col">
      <ConsoleBody
        connectionId={connectionId}
        serviceId={service.id}
        view={view}
        onView={setView}
      />
    </div>
  );
}

function ConsoleBody({
  connectionId,
  serviceId,
  view,
  onView,
}: {
  connectionId: string;
  serviceId: string;
  view: View;
  onView(view: View): void;
}) {
  const { can } = useMe(connectionId);
  const allowed = can("TERMINAL_OPEN");
  const feed = useAtomValue(terminalAtom(`${connectionId}:${serviceId}`));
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

  const run = async (command: string) => {
    setError(null);
    setBusy(true);
    try {
      const client = await daemon(connectionId);
      if (active) await client.terminal.input({ sessionId: active.id, data: command });
      else await client.terminal.run({ id: serviceId, command });
      onView("commands");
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
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 px-6 py-2.5">
        <SegmentedControl<View>
          aria-label="Console view"
          value={view}
          onValueChange={onView}
          options={[
            { value: "output", label: "App output" },
            {
              value: "commands",
              label: running.length > 0 ? `Commands · ${running.length} running` : "Commands",
            },
          ]}
        />
        {view === "commands" && (
          <div className="flex items-center gap-1.5">
            {active && (
              <Button variant="outline" size="sm" onClick={() => void kill(active)}>
                <SquareIcon />
                Stop command
              </Button>
            )}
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
          </div>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden border-t border-border bg-neutral-950 dark:border-white/8">
        {view === "output" ? (
          <OutputLines connectionId={connectionId} serviceId={serviceId} />
        ) : (
          <CommandLines lines={feed.lines} />
        )}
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
    </>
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
}: {
  children: ReactNode;
  deps: unknown;
  empty: boolean;
  /** E3: what will show up here, not just "nothing yet". */
  emptyText: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const last = useRef({ top: 0, height: 0, client: 0 });
  const [follow, setFollow] = useState(true);
  const followRef = useRef(true);
  followRef.current = follow;
  const pin = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    last.current = { top: el.scrollTop, height: el.scrollHeight, client: el.clientHeight };
  };
  useLayoutEffect(() => {
    if (follow) pin();
  }, [deps, follow]);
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
      {!follow && (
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

function Line({ ts, stream, text }: { ts: number; stream: string; text: string }) {
  const error = stream === "stderr";
  return (
    <div
      className={cn(
        "flex gap-3 break-all whitespace-pre-wrap [contain-intrinsic-size:auto_1.25rem] [content-visibility:auto]",
        STREAM[stream],
        error && "-mx-4 bg-red-500/8 px-4",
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
      {stream === "stdin" ? (
        <span>
          <span className="text-neutral-500 select-none">❯ </span>
          {text}
        </span>
      ) : (
        <AnsiText text={text} />
      )}
    </div>
  );
}

function OutputLines({ connectionId, serviceId }: { connectionId: string; serviceId: string }) {
  const { lines, error } = useAtomValue(logTailAtom(`${connectionId}:${serviceId}`));
  return (
    <FollowBox
      deps={lines}
      empty={lines.length === 0 && error === null}
      emptyText="The app's output shows up here when it starts."
    >
      {error !== null && <p className="text-red-400">{errorMessage(error)}</p>}
      {lines.map((line: LogLine, i) => (
        <Line key={i} ts={line.ts} stream={line.stream} text={line.text} />
      ))}
    </FollowBox>
  );
}

function CommandLines({ lines }: { lines: readonly TerminalLine[] }) {
  return (
    <FollowBox
      deps={lines}
      empty={lines.length === 0}
      emptyText="Commands you run show up here. Try npm install."
    >
      {lines.map((line) => (
        <Line key={line.seq} ts={line.ts} stream={line.stream} text={line.text} />
      ))}
    </FollowBox>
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
      <div className="flex items-center gap-2 border-t border-white/8 px-4 py-2.5 text-xs text-neutral-500">
        <LockIcon className="size-3.5" />
        Running commands needs the “Use the console” permission.
      </div>
    );
  }
  return (
    <div className="border-t border-white/8">
      {error && <div className="px-4 pt-2 text-xs text-red-400">{error}</div>}
      <label className="flex items-center gap-2 px-4 py-2.5 font-mono text-(length:--code-font-size)">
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
          aria-label={active ? `Type into ${active.command}` : "Run a command"}
          placeholder={
            active
              ? `Typing into “${active.command}” · Enter to send · ${isMac() ? "⌃" : "Ctrl+"}C to stop`
              : "Run a command in the app folder, e.g. npm install"
          }
          className="min-w-0 flex-1 bg-transparent text-neutral-100 caret-sky-400 outline-none placeholder:text-neutral-600"
        />
      </label>
    </div>
  );
}
