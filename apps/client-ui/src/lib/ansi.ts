/**
 * ANSI escape codes → styled text segments, for console output. Handles SGR (colors and text
 * styles: 16 colors, 256 colors and 24-bit), drops cursor movement and other control sequences,
 * keeps the text of OSC 8 hyperlinks, and keeps only what's after the last carriage return so
 * progress bars show their final state.
 */
export interface AnsiStyle {
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  inverse?: boolean;
  strike?: boolean;
}

export interface AnsiSegment {
  text: string;
  style: AnsiStyle;
}

/** The 16 basic colors, tuned for the console's dark background. */
export const ANSI_COLORS = [
  "#3f3f46", // black
  "#f87171", // red
  "#4ade80", // green
  "#facc15", // yellow
  "#60a5fa", // blue
  "#e879f9", // magenta
  "#22d3ee", // cyan
  "#e4e4e7", // white
  "#71717a", // bright black
  "#fca5a5", // bright red
  "#86efac", // bright green
  "#fde047", // bright yellow
  "#93c5fd", // bright blue
  "#f0abfc", // bright magenta
  "#67e8f9", // bright cyan
  "#fafafa", // bright white
] as const;

/** xterm 256-color palette entry. */
export function color256(n: number): string | undefined {
  if (n < 0 || n > 255 || !Number.isInteger(n)) return undefined;
  if (n < 16) return ANSI_COLORS[n];
  if (n >= 232) {
    const v = 8 + (n - 232) * 10;
    return `rgb(${v},${v},${v})`;
  }
  const i = n - 16;
  const level = (x: number) => (x === 0 ? 0 : 55 + x * 40);
  return `rgb(${level(Math.floor(i / 36))},${level(Math.floor(i / 6) % 6)},${level(i % 6)})`;
}

// ESC [ params intermediates final | ESC ] ... (BEL | ESC \) | ESC + one char
const ESCAPE =
  // eslint-disable-next-line no-control-regex
  /\x1b\[([0-9:;?<=>]*)[ -/]*([@-~])|\x1b\]([^\x07\x1b]*)(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|\x1b[()*+][0-9A-Za-z]/g;

function applySgr(style: AnsiStyle, params: string): AnsiStyle {
  const codes = params === "" ? [0] : params.split(/[;:]/).map((p) => (p === "" ? 0 : Number(p)));
  let next = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i]!;
    if (c === 0) next = {};
    else if (c === 1) next.bold = true;
    else if (c === 2) next.dim = true;
    else if (c === 3) next.italic = true;
    else if (c === 4) next.underline = true;
    else if (c === 7) next.inverse = true;
    else if (c === 9) next.strike = true;
    else if (c === 22) next.bold = next.dim = false;
    else if (c === 23) next.italic = false;
    else if (c === 24) next.underline = false;
    else if (c === 27) next.inverse = false;
    else if (c === 29) next.strike = false;
    else if (c >= 30 && c <= 37) next.fg = ANSI_COLORS[c - 30];
    else if (c >= 90 && c <= 97) next.fg = ANSI_COLORS[c - 90 + 8];
    else if (c === 39) delete next.fg;
    else if (c >= 40 && c <= 47) next.bg = ANSI_COLORS[c - 40];
    else if (c >= 100 && c <= 107) next.bg = ANSI_COLORS[c - 100 + 8];
    else if (c === 49) delete next.bg;
    else if (c === 38 || c === 48) {
      const key = c === 38 ? "fg" : "bg";
      if (codes[i + 1] === 5) {
        const value = color256(codes[i + 2] ?? -1);
        if (value) next[key] = value;
        i += 2;
      } else if (codes[i + 1] === 2) {
        const [r, g, b] = [codes[i + 2], codes[i + 3], codes[i + 4]];
        if ([r, g, b].every((v) => v !== undefined && v >= 0 && v <= 255)) {
          next[key] = `rgb(${r},${g},${b})`;
        }
        i += 4;
      }
    }
  }
  return next;
}

/** Split one line of output into styled segments, starting from `initial` (default: plain). */
export function parseAnsi(
  line: string,
  initial: AnsiStyle = {},
): { segments: AnsiSegment[]; style: AnsiStyle } {
  // Carriage returns redraw the line: keep the last non-empty frame.
  if (line.includes("\r")) {
    const frames = line.split("\r");
    line = frames.findLast((f) => f.replace(ESCAPE, "") !== "") ?? "";
  }
  const segments: AnsiSegment[] = [];
  let style = initial;
  let last = 0;
  const push = (text: string) => {
    if (!text) return;
    // eslint-disable-next-line no-control-regex
    const clean = text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
    if (clean) segments.push({ text: clean, style });
  };
  for (const match of line.matchAll(ESCAPE)) {
    push(line.slice(last, match.index));
    last = match.index + match[0].length;
    if (match[2] === "m" && !match[1]?.startsWith("?")) style = applySgr(style, match[1] ?? "");
  }
  push(line.slice(last));
  return { segments, style };
}

export function hasAnsi(text: string): boolean {
  return text.includes("\x1b") || text.includes("\r");
}

/** Inline CSS for a segment's style. */
export function ansiCss(style: AnsiStyle): Record<string, string> | undefined {
  const fg = style.inverse ? (style.bg ?? "#0a0a0a") : style.fg;
  const bg = style.inverse ? (style.fg ?? ANSI_COLORS[7]) : style.bg;
  const css: Record<string, string> = {};
  if (fg) css.color = fg;
  if (bg) css.backgroundColor = bg;
  if (style.bold) css.fontWeight = "600";
  if (style.dim) css.opacity = "0.65";
  if (style.italic) css.fontStyle = "italic";
  const lines = [style.underline && "underline", style.strike && "line-through"].filter(Boolean);
  if (lines.length) css.textDecoration = lines.join(" ");
  return Object.keys(css).length ? css : undefined;
}
