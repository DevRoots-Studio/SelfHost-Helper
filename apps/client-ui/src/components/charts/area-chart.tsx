import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "../../lib/cn";
import { niceBytesMax, niceMax, runs } from "./scale";

export interface Point {
  t: number;
  value: number;
}

/** Something that happened at a moment, drawn as a line across the chart. */
export interface Marker {
  t: number;
  label: string;
  bad?: boolean;
}

/** The plot's own units; it stretches to its box, so only shapes go in it, never text. */
const W = 1000;
const H = 100;
/** Markers closer than this share of the width don't both get a label. */
const LABEL_ROOM = 0.05;

/**
 * One series over time: a line over a faint fill, a recessive grid with the axis' top and zero,
 * and a crosshair with a tooltip. The moment read (`at`) belongs to the parent, so charts of the
 * same period read together. The series color is the theme's accent; text stays in text colors.
 */
export function AreaChart({
  points,
  label,
  format,
  summary,
  timeFormat,
  gap,
  at,
  onAt,
  markers = [],
  minMax = 1,
  bytes = false,
  timeAxis = false,
  waiting,
}: {
  points: readonly Point[];
  label: string;
  format(value: number): string;
  /** The chart's content in words, for its name; the page shows it too (D1). */
  summary: string;
  /** How a point's time reads in the tooltip and on the axis. */
  timeFormat: Intl.DateTimeFormat;
  /** The longest time between two samples that still counts as unbroken. */
  gap: number;
  at: number | null;
  onAt(t: number | null): void;
  markers?: readonly Marker[];
  /** The y-axis never tops out below this (so a quiet app doesn't look busy). */
  minMax?: number;
  /** Round the axis top in binary units. */
  bytes?: boolean;
  /** Write the first and last moment under the plot. */
  timeAxis?: boolean;
  /** Shown over the chart until it has two points to draw a line between. */
  waiting: string;
}) {
  const gradient = useId();
  const plot = useRef<HTMLDivElement>(null);
  // Points reached from the keyboard are announced; pointer hover only shows the tooltip.
  const [keyboard, setKeyboard] = useState(false);

  const max = (bytes ? niceBytesMax : niceMax)(Math.max(minMax, ...points.map((p) => p.value)));
  const t0 = points[0]?.t ?? 0;
  const t1 = points.at(-1)?.t ?? 1;
  const span = Math.max(t1 - t0, 1);
  const x = (t: number) => (t - t0) / span;
  const y = (v: number) => 1 - v / max;
  const drawn = points.length > 1;
  const shapes = drawn
    ? runs(points, gap).map((run) => {
        const at = (p: Point) => `${(x(p.t) * W).toFixed(1)},${(y(p.value) * H).toFixed(2)}`;
        // A lone sample is a line to itself, which the round cap draws as a dot.
        const line = `M${run.map(at).join("L")}${run.length === 1 ? `L${at(run[0]!)}` : ""}`;
        const [from, to] = [x(run[0]!.t) * W, x(run.at(-1)!.t) * W];
        return { line, area: `${line}L${to.toFixed(1)},${H}L${from.toFixed(1)},${H}Z` };
      })
    : [];

  let labelled = -1;
  const marks = (drawn ? markers : [])
    .filter((m) => m.t >= t0 && m.t <= t1)
    .sort((a, b) => a.t - b.t)
    .map((m) => {
      const show = labelled < 0 || x(m.t) - labelled > LABEL_ROOM;
      if (show) labelled = x(m.t);
      return { ...m, show };
    });

  const nearest = (t: number) =>
    points.reduce(
      (best, p, i) => (Math.abs(p.t - t) < Math.abs(points[best]!.t - t) ? i : best),
      0,
    );
  const index = at !== null && points.length > 0 ? nearest(at) : null;
  const read = index !== null ? points[index] : undefined;

  const onKeyDown = (event: KeyboardEvent) => {
    if (points.length === 0) return;
    const last = points.length - 1;
    const next = {
      ArrowLeft: (index ?? points.length) - 1,
      ArrowRight: (index ?? -1) + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setKeyboard(true);
    onAt(points[Math.max(0, Math.min(last, next))]!.t);
  };

  const onMove = (event: PointerEvent) => {
    const rect = plot.current?.getBoundingClientRect();
    if (!rect || points.length === 0) return;
    setKeyboard(false);
    onAt(points[nearest(t0 + ((event.clientX - rect.left) / rect.width) * span)]!.t);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_3.75rem] gap-x-3 gap-y-1.5 text-xs text-muted-foreground tabular-nums">
      <div
        ref={plot}
        role="img"
        tabIndex={0}
        aria-label={`${label}. ${summary}.${drawn ? " Use the arrow keys to read each point." : ""}`}
        className="relative h-36 touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
        onPointerMove={onMove}
        onPointerLeave={() => !keyboard && onAt(null)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setKeyboard(false);
          onAt(null);
        }}
      >
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="absolute inset-0 size-full overflow-visible"
        >
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0, H / 2, H].map((v) => (
            <line
              key={v}
              x1={0}
              x2={W}
              y1={v}
              y2={v}
              stroke="var(--border)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {shapes.map(({ line, area }) => (
            <g key={line}>
              <path d={area} fill={`url(#${gradient})`} />
              <path
                d={line}
                fill="none"
                stroke="var(--primary)"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </svg>
        {marks.map((m) => (
          <span
            key={`${m.label}.${m.t}`}
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute inset-y-0 border-s border-dashed",
              m.bad ? "border-destructive/70" : "border-foreground/30",
            )}
            style={{ left: `${x(m.t) * 100}%` }}
          >
            {m.show && (
              <span
                className={cn(
                  "absolute top-0.5 rounded-sm bg-background px-1",
                  x(m.t) > 0.94 ? "end-1" : "start-1",
                  m.bad && "text-destructive-foreground",
                )}
              >
                {m.label}
              </span>
            )}
          </span>
        ))}
        {read && (
          <>
            <span
              className="pointer-events-none absolute inset-y-0 w-px bg-muted-foreground/60"
              style={{ left: `${x(read.t) * 100}%` }}
            />
            <span
              className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary"
              style={{ left: `${x(read.t) * 100}%`, top: `${y(read.value) * 100}%` }}
            />
            <div
              role="tooltip"
              className="pointer-events-none absolute top-0 z-10 flex -translate-x-1/2 flex-col rounded-md border border-border bg-popover px-2 py-1 whitespace-nowrap shadow-md"
              style={{ left: `clamp(3rem, ${x(read.t) * 100}%, calc(100% - 3rem))` }}
            >
              <span className="font-medium text-popover-foreground">{format(read.value)}</span>
              <span>{timeFormat.format(read.t)}</span>
            </div>
          </>
        )}
        {!drawn && (
          <p className="absolute inset-0 flex items-center justify-center">
            <span className="bg-background px-2">{waiting}</span>
          </p>
        )}
      </div>
      <div aria-hidden="true" className="relative">
        <span className="absolute top-0 -translate-y-1/2">{format(max)}</span>
        <span className="absolute bottom-0 translate-y-1/2">0</span>
      </div>
      {timeAxis && (
        <div aria-hidden="true" className="flex h-4 justify-between">
          {drawn && (
            <>
              <span>{timeFormat.format(t0)}</span>
              <span>{timeFormat.format(t1)}</span>
            </>
          )}
        </div>
      )}
      <p role="status" className="sr-only">
        {keyboard && read ? `${timeFormat.format(read.t)}, ${format(read.value)}` : ""}
      </p>
    </div>
  );
}
