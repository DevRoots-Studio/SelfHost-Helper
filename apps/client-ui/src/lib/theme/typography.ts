/** Fonts and sizes people can pick in Settings → Appearance. */
export interface Typography {
  /** Interface font: a preset key or a custom family name. */
  ui: string;
  /** Interface text size in px (14 = normal); scales the whole UI. */
  uiSize: number;
  /** Large titles: a contrasting serif, or the interface font. */
  heading: string;
  /** Code editor and console font. */
  code: string;
  codeSize: number;
}

export interface FontChoice {
  key: string;
  label: string;
  stack: string;
  /** Loads the font's CSS on demand; absent for fonts that ship in the main stylesheet. */
  load?: () => Promise<unknown>;
}

const SANS_FALLBACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif';
const MONO_FALLBACK = 'ui-monospace, "SF Mono", "Cascadia Code", Menlo, Consolas, monospace';

export const UI_FONTS: readonly FontChoice[] = [
  { key: "geist", label: "Geist", stack: `"Geist Variable", ${SANS_FALLBACK}` },
  {
    key: "inter",
    label: "Inter",
    stack: `"Inter Variable", ${SANS_FALLBACK}`,
    load: () => import("../../styles/fonts/inter.css"),
  },
  {
    key: "ibm-plex-sans",
    label: "IBM Plex Sans",
    stack: `"IBM Plex Sans Variable", ${SANS_FALLBACK}`,
    load: () => import("../../styles/fonts/ibm-plex-sans.css"),
  },
  {
    key: "manrope",
    label: "Manrope",
    stack: `"Manrope Variable", ${SANS_FALLBACK}`,
    load: () => import("../../styles/fonts/manrope.css"),
  },
  {
    key: "figtree",
    label: "Figtree",
    stack: `"Figtree Variable", ${SANS_FALLBACK}`,
    load: () => import("../../styles/fonts/figtree.css"),
  },
  {
    key: "atkinson",
    label: "Atkinson Hyperlegible Next",
    stack: `"Atkinson Hyperlegible Next Variable", ${SANS_FALLBACK}`,
    load: () => import("../../styles/fonts/atkinson-hyperlegible-next.css"),
  },
  { key: "system", label: "System", stack: SANS_FALLBACK },
];

export const HEADING_FONTS: readonly FontChoice[] = [
  { key: "serif", label: "Instrument Serif", stack: '"Instrument Serif", Georgia, serif' },
  {
    key: "fraunces",
    label: "Fraunces",
    stack: '"Fraunces Variable", Georgia, serif',
    load: () => import("../../styles/fonts/fraunces.css"),
  },
  {
    key: "newsreader",
    label: "Newsreader",
    stack: '"Newsreader Variable", Georgia, serif',
    load: () => import("../../styles/fonts/newsreader.css"),
  },
  {
    key: "space-grotesk",
    label: "Space Grotesk",
    stack: `"Space Grotesk Variable", ${SANS_FALLBACK}`,
    load: () => import("../../styles/fonts/space-grotesk.css"),
  },
  { key: "interface", label: "Same as interface", stack: "var(--font-sans)" },
];

export const CODE_FONTS: readonly FontChoice[] = [
  { key: "geist-mono", label: "Geist Mono", stack: `"Geist Mono Variable", ${MONO_FALLBACK}` },
  {
    key: "jetbrains-mono",
    label: "JetBrains Mono",
    stack: `"JetBrains Mono Variable", ${MONO_FALLBACK}`,
    load: () => import("../../styles/fonts/jetbrains-mono.css"),
  },
  {
    key: "fira-code",
    label: "Fira Code",
    stack: `"Fira Code Variable", ${MONO_FALLBACK}`,
    load: () => import("../../styles/fonts/fira-code.css"),
  },
  {
    key: "ibm-plex-mono",
    label: "IBM Plex Mono",
    stack: `"IBM Plex Mono", ${MONO_FALLBACK}`,
    load: () => import("../../styles/fonts/ibm-plex-mono.css"),
  },
  {
    key: "source-code-pro",
    label: "Source Code Pro",
    stack: `"Source Code Pro Variable", ${MONO_FALLBACK}`,
    load: () => import("../../styles/fonts/source-code-pro.css"),
  },
  { key: "system-mono", label: "System", stack: MONO_FALLBACK },
];

export const UI_SIZES = [12, 13, 14, 15, 16, 17, 18] as const;
export const CODE_SIZES = [11, 12, 13, 14, 15, 16, 18, 20] as const;

export const DEFAULT_TYPOGRAPHY: Typography = {
  ui: "geist",
  uiSize: 14,
  heading: "serif",
  code: "geist-mono",
  codeSize: 13,
};

/** A family stack for a preset key, or a quoted custom family with a fallback. */
export function fontStack(choices: readonly FontChoice[], value: string, fallback: string): string {
  const preset = choices.find((c) => c.key === value);
  if (preset) return preset.stack;
  const family = value.replace(/["\\;{}]/g, "").trim();
  return family ? `"${family}", ${fallback}` : (choices[0]?.stack ?? fallback);
}

const loaded = new Set<string>();

/** Whether a preset's font is available (bundled, or already loaded) so it can preview itself. */
export function isFontLoaded(choice: FontChoice): boolean {
  return !choice.load || loaded.has(choice.key + choice.stack);
}

/** Loads the CSS of a preset font (once); resolves quietly for custom names and on failure. */
export async function loadFont(choices: readonly FontChoice[], value: string): Promise<void> {
  const preset = choices.find((c) => c.key === value);
  if (!preset?.load) return;
  try {
    await preset.load();
    loaded.add(preset.key + preset.stack);
  } catch {
    // the fallback stack keeps the text readable
  }
}

/** Loads whatever fonts the typography choice needs. */
export async function loadTypographyFonts(t: Typography): Promise<void> {
  await Promise.all([
    loadFont(UI_FONTS, t.ui),
    loadFont(HEADING_FONTS, t.heading),
    loadFont(CODE_FONTS, t.code),
  ]);
}

/** CSS variables (and the root font size) for the chosen typography. */
export function typographyVariables(t: Typography): Record<string, string> {
  return {
    "--font-sans": fontStack(UI_FONTS, t.ui, SANS_FALLBACK),
    "--font-heading": fontStack(HEADING_FONTS, t.heading, "var(--font-sans)"),
    "--font-mono": fontStack(CODE_FONTS, t.code, MONO_FALLBACK),
    // --text-scale is the phone's own text size (lib/device/phone.ts); computers don't set it.
    "--code-font-size": `calc(${t.codeSize}px * var(--text-scale, 1))`,
    // Tailwind sizes are in rem, so the root size scales the whole interface (14px text = 16px rem).
    "font-size": `calc(${(16 * t.uiSize) / 14}px * var(--text-scale, 1))`,
  };
}

export function parseTypography(raw: unknown): Typography | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Partial<Record<keyof Typography, unknown>>;
  const str = (v: unknown, d: string) => (typeof v === "string" && v.length <= 80 ? v : d);
  const num = (v: unknown, d: number, min: number, max: number) =>
    typeof v === "number" && v >= min && v <= max ? v : d;
  return {
    ui: str(r.ui, DEFAULT_TYPOGRAPHY.ui),
    uiSize: num(r.uiSize, DEFAULT_TYPOGRAPHY.uiSize, 11, 20),
    heading: str(r.heading, DEFAULT_TYPOGRAPHY.heading),
    code: str(r.code, DEFAULT_TYPOGRAPHY.code),
    codeSize: num(r.codeSize, DEFAULT_TYPOGRAPHY.codeSize, 10, 24),
  };
}
