import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export interface Point {
  t: number;
  value: number;
}

const W = 600;
const H = 140;
const PAD = { top: 10, right: 6, bottom: 18, left: 44 };

const time = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const minutes = new Intl.NumberFormat(undefined, {
  style: "unit",
  unit: "minute",
  unitDisplay: "long",
});

/** "over the last minute", "over the last 5 minutes" (D2: wording from Intl, not `${n} minutes`). */
export function overTheLast(ms: number): string {
  const n = Math.max(1, Math.round(ms / 60000));
  return n === 1 ? "over the last minute" : `over the last ${minutes.format(n)}`;
}

/** Round a maximum up to a tidy axis top (1, 2, 2.5, 5 × 10ⁿ). */
export function niceMax(value: number): number {
  if (value <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * exp;
}

/** Like `niceMax`, but in 1024 steps so byte axes read 256 MB, 512 MB, 1 GB. */
export function niceBytesMax(bytes: number): number {
  let unit = 1;
  while (bytes / unit >= 1024) unit *= 1024;
  return niceMax(bytes / unit) * unit;
}

/**
 * One series over time: a 2px line over a faint fill, a recessive grid with three ticks on a
 * single y-axis, and a crosshair with a tooltip on hover (dataviz skill: line/area anatomy).
 * The series color is the theme's accent; values and labels stay in text colors.
 */
export function AreaChart({
  points,
  label,
  format,
  minMax = 1,
  bytes = false,
  summary: given,
  period,
  timeFormat = time,
  waiting = "Collecting data…",
}: {
  points: readonly Point[];
  label: string;
  format(value: number): string;
  /** The y-axis never tops out below this (so a quiet app doesn't look busy). */
  minMax?: number;
  /** Round the axis top in binary units. */
  bytes?: boolean;
  /** Replaces the live "Now · Peak · Average" line (e.g. for recorded history). */
  summary?: string | null;
  /** "over the last 7 days", for the chart's name; by default from the points' span. */
  period?: string;
  /** How a point's time reads in the tooltip (dates, for history). */
  timeFormat?: Intl.DateTimeFormat;
  /** Shown over the chart until it has two points to draw a line between. */
  waiting?: string;
}) {
  const gradient = useId();
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // Points reached from the keyboard are announced; pointer hover only shows the tooltip.
  const [keyboard, setKeyboard] = useState(false);

  const max = (bytes ? niceBytesMax : niceMax)(Math.max(minMax, ...points.map((p) => p.value)));
  const t0 = points[0]?.t ?? 0;
  const t1 = points.at(-1)?.t ?? 1;
  const span = Math.max(t1 - t0, 1);
  const x = (t: number) => PAD.left + ((t - t0) / span) * (W - PAD.left - PAD.right);
  const y = (v: number) => PAD.top + (1 - v / max) * (H - PAD.top - PAD.bottom);
  const line = points
    .map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join("");
  const baseline = y(0);
  const area =
    points.length > 1
      ? `${line}L${x(t1).toFixed(1)},${baseline}L${x(t0).toFixed(1)},${baseline}Z`
      : "";
  const ticks = [0, max / 2, max];
  const hovered = hover !== null ? points[hover] : undefined;

  // D1: the chart's content in words, visible and as its name.
  const values = points.map((p) => p.value);
  const summary =
    given !== undefined
      ? given
      : points.length > 1
        ? `Now ${format(values.at(-1)!)} · Peak ${format(Math.max(...values))} · Average ${format(values.reduce((a, b) => a + b, 0) / values.length)}`
        : null;
  const name = summary
    ? `${label}, ${period ?? overTheLast(span)}. ${summary}. Use the arrow keys to read each point.`
    : `${label}. Collecting data.`;

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (points.length === 0) return;
    const last = points.length - 1;
    const next = {
      ArrowLeft: (hover ?? points.length) - 1,
      ArrowRight: (hover ?? -1) + 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setKeyboard(true);
    setHover(Math.max(0, Math.min(last, next)));
  };

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const rect = svg.current?.getBoundingClientRect();
    if (!rect || points.length === 0) return;
    const px = ((event.clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < points.length; i++) {
      if (Math.abs(x(points[i]!.t) - px) < Math.abs(x(points[best]!.t) - px)) best = i;
    }
    setKeyboard(false);
    setHover(best);
  };

  return (
    <div className="relative flex flex-col gap-2">
      {/* Always one line, there before the first sample: the chart never drops under it when
          numbers arrive or wrap. The full text is in the tooltip and the chart's name. */}
      <p
        className="truncate text-sm text-muted-foreground tabular-nums"
        title={summary || undefined}
      >
        {summary || "\u00a0"}
      </p>
      <div className="relative">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          tabIndex={0}
          aria-label={name}
          className="h-36 w-full touch-none overflow-visible rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          onPointerMove={onMove}
          onPointerLeave={() => !keyboard && setHover(null)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            setKeyboard(false);
            setHover(null);
          }}
        >
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(v)}
                y2={y(v)}
                stroke="var(--border)"
                strokeDasharray={v === 0 ? undefined : "2 4"}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={PAD.left - 8}
                y={y(v)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-muted-foreground text-[10px] tabular-nums"
              >
                {format(v)}
              </text>
            </g>
          ))}
          {area && <path d={area} fill={`url(#${gradient})`} />}
          {points.length > 1 && (
            <path
              d={line}
              fill="none"
              stroke="var(--primary)"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
          {hovered && (
            <line
              x1={x(hovered.t)}
              x2={x(hovered.t)}
              y1={PAD.top}
              y2={baseline}
              stroke="var(--muted-foreground)"
              strokeOpacity={0.5}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {hovered && (
          <>
            <span
              className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary"
              style={{
                left: `${(x(hovered.t) / W) * 100}%`,
                top: `${(y(hovered.value) / H) * 100}%`,
              }}
            />
            <div
              role="tooltip"
              className="pointer-events-none absolute top-0 z-10 flex -translate-x-1/2 flex-col rounded-md border border-border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-md"
              style={{ left: `${Math.min(Math.max((x(hovered.t) / W) * 100, 12), 88)}%` }}
            >
              <span className="font-medium tabular-nums">{format(hovered.value)}</span>
              <span className="text-muted-foreground tabular-nums">
                {timeFormat.format(hovered.t)}
              </span>
            </div>
          </>
        )}
        {points.length < 2 && (
          <p className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
            {waiting}
          </p>
        )}
      </div>
      <p role="status" className="sr-only">
        {keyboard && hovered ? `${timeFormat.format(hovered.t)}, ${format(hovered.value)}` : ""}
      </p>
    </div>
  );
}
