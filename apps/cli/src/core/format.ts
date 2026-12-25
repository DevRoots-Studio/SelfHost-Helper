/** Output formatting helpers: tables, colors, sizes, durations, and sparklines. */

export interface Style {
  bold(text: string): string;
  dim(text: string): string;
  red(text: string): string;
  green(text: string): string;
  yellow(text: string): string;
  cyan(text: string): string;
  blue(text: string): string;
}

const wrap =
  (open: number, close: number) =>
  (text: string): string =>
    `\x1b[${open}m${text}\x1b[${close}m`;

const identity = (text: string): string => text;

export const PLAIN_STYLE: Style = {
  bold: identity,
  dim: identity,
  red: identity,
  green: identity,
  yellow: identity,
  cyan: identity,
  blue: identity,
};

export const ANSI_STYLE: Style = {
  bold: wrap(1, 22),
  dim: wrap(2, 22),
  red: wrap(31, 39),
  green: wrap(32, 39),
  yellow: wrap(33, 39),
  blue: wrap(34, 39),
  cyan: wrap(36, 39),
};

export function createStyle(color: boolean): Style {
  return color ? ANSI_STYLE : PLAIN_STYLE;
}

/** Strip ANSI escape codes when measuring visible column widths. */
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*m/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, "");
}

function padVisible(text: string, width: number, align: "left" | "right" = "left"): string {
  const len = stripAnsi(text).length;
  if (len >= width) return text;
  const pad = " ".repeat(width - len);
  return align === "right" ? pad + text : text + pad;
}

export interface TableColumn {
  header: string;
  align?: "left" | "right";
}

/** Render a clean, borderless CLI table with aligned columns. */
export function formatTable(
  columns: readonly (string | TableColumn)[],
  rows: readonly (readonly string[])[],
  style: Style = PLAIN_STYLE,
): string[] {
  const cols: TableColumn[] = columns.map((c) => (typeof c === "string" ? { header: c } : c));
  const widths = cols.map((col, idx) =>
    Math.max(stripAnsi(col.header).length, ...rows.map((row) => stripAnsi(row[idx] ?? "").length)),
  );

  const lines: string[] = [];
  const headerLine = cols
    .map((col, idx) => {
      const padded = padVisible(col.header, widths[idx]!, col.align);
      return style.bold(padded);
    })
    .join("  ")
    .trimEnd();
  lines.push(headerLine);

  for (const row of rows) {
    const line = cols
      .map((col, idx) => padVisible(row[idx] ?? "", widths[idx]!, col.align))
      .join("  ")
      .trimEnd();
    lines.push(line);
  }
  return lines;
}

/** Render aligned `Key:   value` pairs. */
export function formatKeyValue(
  pairs: readonly [string, string][],
  style: Style = PLAIN_STYLE,
): string[] {
  const width = Math.max(...pairs.map(([k]) => k.length), 0);
  return pairs.map(([k, v]) => `${style.dim(`${k}:`.padEnd(width + 1))}  ${v}`.trimEnd());
}

/** Format byte counts cleanly (e.g. `128 MB`, `1.4 GB`). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = -1;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

/** Format a duration in ms into concise human text (e.g. `2h 14m`, `45s`). */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86_400);
  const hours = Math.floor((totalSec % 86_400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  if (mins > 0) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  return `${secs}s`;
}

/** Format a Unix epoch ms timestamp as ISO without fractional seconds (`YYYY-MM-DD HH:MM:SS`). */
export function formatTimestamp(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

/** Relative time like `3m ago`, `2d ago`, or `in 5m`. */
export function formatRelativeTime(ms: number, now = Date.now()): string {
  const diff = now - ms;
  if (Math.abs(diff) < 5_000) return "just now";
  if (diff > 0) return `${formatDuration(diff)} ago`;
  return `in ${formatDuration(-diff)}`;
}

/** Colorize a service runtime status or deployment state. */
export function colorStatus(state: string, style: Style): string {
  switch (state) {
    case "running":
    case "online":
    case "secure":
    case "ready":
    case "available":
    case "succeeded":
      return style.green(state);
    case "starting":
    case "queued":
    case "preparing":
    case "building":
    case "installing":
    case "waiting":
    case "degraded":
    case "stopping":
      return style.yellow(state);
    case "failed":
    case "crashed":
    case "error":
    case "unavailable":
    case "missing":
      return style.red(state);
    default:
      return style.dim(state);
  }
}

const SPARK_BARS = "▁▂▃▄▅▆▇█";

/** Render a compact Unicode sparkline for a series of non-negative numbers. */
export function sparkline(values: readonly number[], maxWidth = 40): string {
  if (values.length === 0) return "";
  const sampled =
    values.length <= maxWidth
      ? values
      : Array.from({ length: maxWidth }, (_, idx) => {
          const pos = Math.floor((idx / maxWidth) * values.length);
          return values[pos] ?? 0;
        });
  const max = Math.max(...sampled, 0);
  if (max === 0) return SPARK_BARS[0]!.repeat(sampled.length);
  return sampled
    .map((v) => {
      const idx = Math.min(
        SPARK_BARS.length - 1,
        Math.max(0, Math.round((v / max) * (SPARK_BARS.length - 1))),
      );
      return SPARK_BARS[idx];
    })
    .join("");
}

/** Parse a human time span like `1h`, `24h`, `7d`, `30m`, epoch ms, or ISO date into epoch ms. */
export function parseSince(input: string, now = Date.now()): number | undefined {
  const trimmed = input.trim();
  const rel = /^(\d+)\s*(s|m|h|d|w)$/i.exec(trimmed);
  if (rel) {
    const amount = Number.parseInt(rel[1]!, 10);
    const unit = rel[2]!.toLowerCase();
    const mult: Record<string, number> = {
      s: 1000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
      w: 604_800_000,
    };
    return now - amount * mult[unit]!;
  }
  if (/^\d{10,16}$/.test(trimmed)) {
    const n = Number.parseInt(trimmed, 10);
    return trimmed.length <= 10 ? n * 1000 : n;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? undefined : parsed;
}
