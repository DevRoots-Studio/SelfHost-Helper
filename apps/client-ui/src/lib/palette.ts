/**
 * Colors people can pick for apps, roles and groups, and the accent colors the UI can use.
 * Keys are stored (app color on the daemon, accent per device), so never rename one.
 */
export const PALETTE = [
  { key: "slate", label: "Slate", value: "oklch(0.554 0.046 257.417)" },
  { key: "red", label: "Red", value: "oklch(0.637 0.237 25.331)" },
  { key: "orange", label: "Orange", value: "oklch(0.705 0.213 47.604)" },
  { key: "amber", label: "Amber", value: "oklch(0.769 0.188 70.08)" },
  { key: "lime", label: "Lime", value: "oklch(0.768 0.233 130.85)" },
  { key: "emerald", label: "Emerald", value: "oklch(0.696 0.17 162.48)" },
  { key: "teal", label: "Teal", value: "oklch(0.704 0.14 182.503)" },
  { key: "sky", label: "Sky", value: "oklch(0.685 0.169 237.323)" },
  { key: "blue", label: "Blue", value: "oklch(0.623 0.214 259.815)" },
  { key: "indigo", label: "Indigo", value: "oklch(0.585 0.233 277.117)" },
  { key: "violet", label: "Violet", value: "oklch(0.606 0.25 292.717)" },
  { key: "fuchsia", label: "Fuchsia", value: "oklch(0.667 0.295 322.15)" },
  { key: "pink", label: "Pink", value: "oklch(0.656 0.241 354.308)" },
  { key: "rose", label: "Rose", value: "oklch(0.645 0.246 16.439)" },
] as const;

export type PaletteKey = (typeof PALETTE)[number]["key"];

const byKey = new Map<string, (typeof PALETTE)[number]>(PALETTE.map((c) => [c.key, c]));

/** CSS color for a palette key (or a stored hex like role colors), with a fallback. */
export function colorValue(key: string | null | undefined, fallback = "var(--muted-foreground)") {
  if (!key) return fallback;
  if (key.startsWith("#")) return key;
  return byKey.get(key)?.value ?? fallback;
}

/** Accent colors for buttons, links and focus rings (theme.css has their light/dark values). */
export const ACCENTS = [
  "indigo",
  "blue",
  "sky",
  "teal",
  "emerald",
  "violet",
  "pink",
  "rose",
  "orange",
] as const;
export type Accent = (typeof ACCENTS)[number];
