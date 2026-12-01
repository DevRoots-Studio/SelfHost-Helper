import type { LogLine, TerminalLine } from "@selfhost/contracts";

/** One line of the console: from the app itself, or from a command run at the prompt. */
export interface Entry {
  key: string;
  ts: number;
  source: "app" | "command";
  stream: "stdout" | "stderr" | "system" | "stdin";
  text: string;
}

export type Filter = "all" | "app" | "commands" | "errors";

/**
 * The app's output and the commands' output as one stream, in time order. Both arrive in order,
 * so this is a merge; on equal times the app's line goes first. Keys stay stable as lines are
 * added (commands have a sequence number; app lines are keyed by time and position within it).
 */
export function mergeStreams(app: readonly LogLine[], commands: readonly TerminalLine[]): Entry[] {
  const out: Entry[] = [];
  let a = 0;
  let c = 0;
  let lastTs = Number.NaN;
  let sameTs = 0;
  const pushApp = (line: LogLine) => {
    sameTs = line.ts === lastTs ? sameTs + 1 : 0;
    lastTs = line.ts;
    out.push({
      key: `a${line.ts}.${sameTs}`,
      ts: line.ts,
      source: "app",
      stream: line.stream,
      text: line.text,
    });
  };
  while (a < app.length || c < commands.length) {
    const next = app[a];
    const cmd = commands[c];
    if (next && (!cmd || next.ts <= cmd.ts)) {
      pushApp(next);
      a++;
    } else if (cmd) {
      out.push({
        key: `c${cmd.seq}`,
        ts: cmd.ts,
        source: "command",
        stream: cmd.stream,
        text: cmd.text,
      });
      c++;
    }
  }
  return out;
}

export function applyFilter(entries: readonly Entry[], filter: Filter): readonly Entry[] {
  if (filter === "all") return entries;
  if (filter === "errors") return entries.filter((e) => e.stream === "stderr");
  const source = filter === "app" ? "app" : "command";
  return entries.filter((e) => e.source === source);
}

/** Where `query` appears in `text`, ignoring case: [start, end) pairs, not overlapping. */
export function findAll(text: string, query: string): [number, number][] {
  const needle = query.toLowerCase();
  if (!needle) return [];
  const hay = text.toLowerCase();
  const ranges: [number, number][] = [];
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
    ranges.push([at, at + needle.length]);
  }
  return ranges;
}

/** Text split into plain and matched parts, for drawing highlights. */
export function splitByRanges(
  text: string,
  ranges: readonly [number, number][],
): { text: string; match: number | null }[] {
  const parts: { text: string; match: number | null }[] = [];
  let at = 0;
  ranges.forEach(([start, end], i) => {
    if (start > at) parts.push({ text: text.slice(at, start), match: null });
    parts.push({ text: text.slice(start, end), match: i });
    at = end;
  });
  if (at < text.length || parts.length === 0) parts.push({ text: text.slice(at), match: null });
  return parts;
}
