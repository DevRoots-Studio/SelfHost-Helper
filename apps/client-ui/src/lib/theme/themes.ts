import {
  contrastRatio,
  hexToOklch,
  oklchCss,
  oklchToHex,
  oklchToRgb,
  relativeLuminance,
  solveLightness,
  type Oklch,
} from "./color";

/** Two colors define a theme variant; everything else is derived from them. */
export interface ThemeColors {
  /** The main background. */
  canvas: string;
  /** Buttons, links, selected things and focus rings. */
  accent: string;
}

export interface ThemeDefinition {
  id: string;
  name: string;
  light: ThemeColors;
  dark: ThemeColors;
  /** Built-in themes can't be edited or removed. */
  builtIn?: boolean;
}

const hex = (l: number, c: number, h: number) => oklchToHex({ l, c, h });

/**
 * Built-in themes. Default matches the design tokens in theme.css; the others are adapted from
 * T3 Code's built-in palettes (MIT, see THIRD_PARTY_NOTICES.md).
 */
export const BUILT_IN_THEMES: readonly ThemeDefinition[] = [
  {
    id: "default",
    name: "Default",
    builtIn: true,
    light: { canvas: "#fcfcfc", accent: hex(0.488, 0.217, 264) },
    dark: { canvas: "#000000", accent: hex(0.571, 0.21, 264) },
  },
  {
    id: "grove",
    name: "Grove",
    builtIn: true,
    light: { canvas: hex(0.972369, 0.005497, 157.15), accent: hex(0.523295, 0.112292, 158.089) },
    dark: { canvas: hex(0.260865, 0.02152, 162.75), accent: hex(0.796228, 0.133058, 157.319) },
  },
  {
    id: "ocean",
    name: "Ocean",
    builtIn: true,
    light: { canvas: hex(0.974199, 0.002856, 241.597), accent: hex(0.536684, 0.120219, 247.01) },
    dark: { canvas: hex(0.242641, 0.024125, 250.573), accent: hex(0.758933, 0.105833, 241.548) },
  },
  {
    id: "ember",
    name: "Ember",
    builtIn: true,
    light: { canvas: hex(0.976527, 0.002685, 60.725), accent: hex(0.552831, 0.129438, 44.656) },
    dark: { canvas: hex(0.245899, 0.019144, 42.044), accent: hex(0.762174, 0.124117, 52.082) },
  },
  {
    id: "iris",
    name: "Iris",
    builtIn: true,
    light: { canvas: hex(0.976531, 0.003855, 303.226), accent: hex(0.525348, 0.15373, 294.176) },
    dark: { canvas: hex(0.225975, 0.031062, 293.741), accent: hex(0.671712, 0.169136, 293.929) },
  },
  {
    id: "orchid",
    name: "Orchid",
    builtIn: true,
    light: { canvas: hex(0.982446, 0.010114, 325.653), accent: hex(0.591646, 0.217985, 0.584) },
    dark: { canvas: hex(0.22813, 0.020366, 307.469), accent: hex(0.460685, 0.185347, 4.099) },
  },
];

export const DEFAULT_THEME_ID = "default";
export const DEFAULT_CONTRAST = 100;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * The full set of CSS variables for one theme variant (theme.css names). Surfaces step away from
 * the canvas in lightness, tinted slightly toward the accent hue; text is solved for contrast.
 * `contrast` (50–150, 100 = normal) widens or narrows the steps between surfaces and borders.
 */
export function deriveThemeVariables(
  colors: ThemeColors,
  contrast = DEFAULT_CONTRAST,
): { dark: boolean; vars: Record<string, string> } {
  const canvas = hexToOklch(colors.canvas) ?? { l: 0.99, c: 0, h: 0 };
  const accent = hexToOklch(colors.accent) ?? { l: 0.5, c: 0.2, h: 264 };
  const canvasRgb = oklchToRgb(canvas);
  const dark = relativeLuminance(canvasRgb) < 0.179;
  const k = clamp(contrast, 50, 150) / 100;
  const hue = canvas.c < 0.02 && accent.c >= 0.02 ? accent.h : canvas.h;
  const tint = Math.min(canvas.c, clamp(accent.c * 0.22, 0.008, 0.045));
  const dir = dark ? 1 : -1;
  const surface = (step: number, chroma = tint): Oklch => ({
    l: clamp(canvas.l + dir * step * k, 0, 1),
    c: chroma,
    h: hue,
  });
  const css = (o: Oklch) => oklchCss(o);

  // Raised surfaces: lighter than the canvas in dark mode; white-ish in light mode.
  const card: Oklch = dark
    ? surface(0.035)
    : { l: clamp(canvas.l + 0.012, 0, 1), c: tint * 0.6, h: hue };
  const popover: Oklch = dark ? surface(0.05) : card;

  // Text: strong foreground, muted foreground solved for readable contrast.
  const fgBase: Oklch = { l: dark ? 0.97 : 0.2, c: Math.min(tint, 0.012), h: hue };
  const fg: Oklch = {
    ...fgBase,
    l: solveLightness(fgBase, canvasRgb, Math.min(15, 12 * k), !dark),
  };
  const mutedTarget = clamp(4.6 + (k - 1) * 4, 3.5, 8);
  const mutedBase: Oklch = { l: canvas.l, c: Math.min(tint, 0.02), h: hue };
  const mutedFg: Oklch = {
    ...mutedBase,
    l: solveLightness(mutedBase, canvasRgb, mutedTarget, !dark),
  };

  // Accent: keep the picked color unless it's too faint against the canvas.
  let primary = accent;
  if (contrastRatio(oklchToRgb(primary), canvasRgb) < 3) {
    primary = { ...accent, l: solveLightness(accent, canvasRgb, 3, !dark) };
  }
  const primaryRgb = oklchToRgb(primary);
  const onPrimary =
    contrastRatio(primaryRgb, { r: 1, g: 1, b: 1 }) >= 3.2
      ? "#ffffff"
      : oklchToHex({ l: 0.18, c: 0.01, h: hue });

  const vars: Record<string, string> = {
    "--background": css(canvas),
    "--foreground": css(fg),
    "--card": css(card),
    "--card-foreground": css(fg),
    "--popover": css(popover),
    "--popover-foreground": css(fg),
    "--primary": css(primary),
    "--primary-foreground": onPrimary,
    "--secondary": css(surface(dark ? 0.03 : 0.02)),
    "--secondary-foreground": css(fg),
    "--muted": css(surface(dark ? 0.03 : 0.02)),
    "--muted-foreground": css(mutedFg),
    "--accent": css(surface(dark ? 0.055 : 0.035)),
    "--accent-foreground": css(fg),
    "--border": css(surface(dark ? 0.12 : 0.085, tint * 1.2)),
    "--input": css(surface(dark ? 0.16 : 0.13, tint * 1.2)),
    "--ring": css(primary),
    "--sidebar": css(dark ? surface(0.02) : surface(0.012)),
    "--sidebar-foreground": css(fg),
    "--sidebar-muted-foreground": css(mutedFg),
    "--sidebar-row-hover": css(surface(dark ? 0.055 : 0.035)),
    "--sidebar-row-active": css(dark ? surface(0.08) : card),
    "--sidebar-border": css(surface(dark ? 0.12 : 0.085, tint * 1.2)),
    "--scrollbar-thumb": css(surface(dark ? 0.2 : 0.16)),
    "--scrollbar-thumb-hover": css(surface(dark ? 0.3 : 0.25)),
  };
  return { dark, vars };
}

/** Every variable a derived theme may set (to clear them when going back to the defaults). */
export const THEME_VARIABLES = Object.keys(deriveThemeVariables(BUILT_IN_THEMES[0]!.light).vars);

/** A new id for a custom theme. */
export function newThemeId(): string {
  return `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
