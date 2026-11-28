/**
 * Small color toolkit for themes: hex, HSV (for the picker), OKLCH (for deriving palettes) and
 * WCAG contrast. No dependencies; conversions follow the CSS Color 4 reference formulas.
 */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}
export interface Oklch {
  l: number;
  c: number;
  h: number;
}
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

const clamp = (v: number, min = 0, max = 1) => Math.min(max, Math.max(min, v));

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1]!;
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  const n = Number.parseInt(h, 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  const part = (v: number) =>
    Math.round(clamp(v) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function rgbToOklch({ r, g, b }: Rgb): Oklch {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(A, B);
  const h = c < 1e-4 ? 0 : (Math.atan2(B, A) * 180) / Math.PI;
  return { l: L, c, h: (h + 360) % 360 };
}

/** OKLCH → sRGB without clamping (values may fall outside 0–1). */
function oklchToRawRgb({ l: L, c, h }: Oklch): Rgb {
  const A = c * Math.cos((h * Math.PI) / 180);
  const B = c * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return {
    r: fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

const inGamut = ({ r, g, b }: Rgb) => [r, g, b].every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH → sRGB, lowering chroma until it fits (keeps lightness and hue). */
export function oklchToRgb(color: Oklch): Rgb {
  const l = clamp(color.l);
  let rgb = oklchToRawRgb({ ...color, l });
  if (inGamut(rgb)) return rgb;
  let lo = 0;
  let hi = color.c;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToRawRgb({ l, c: mid, h: color.h }))) lo = mid;
    else hi = mid;
  }
  rgb = oklchToRawRgb({ l, c: lo, h: color.h });
  return { r: clamp(rgb.r), g: clamp(rgb.g), b: clamp(rgb.b) };
}

export const hexToOklch = (hex: string): Oklch | null => {
  const rgb = parseHex(hex);
  return rgb ? rgbToOklch(rgb) : null;
};

export const oklchToHex = (color: Oklch) => toHex(oklchToRgb(color));

export function oklchCss({ l, c, h }: Oklch, alpha = 1): string {
  const base = `oklch(${(clamp(l) * 100).toFixed(2)}% ${Math.max(0, c).toFixed(4)} ${h.toFixed(2)}`;
  return alpha < 1 ? `${base} / ${(alpha * 100).toFixed(1)}%)` : `${base})`;
}

export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [la, lb] = [relativeLuminance(a), relativeLuminance(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * The lightness (moving away from `against`) at which `color` reaches the target WCAG contrast,
 * found by bisection. Returns the extreme if the target can't be reached.
 */
export function solveLightness(
  color: Oklch,
  against: Rgb,
  target: number,
  darker: boolean,
): number {
  let lo = darker ? 0 : color.l;
  let hi = darker ? color.l : 1;
  const ok = (l: number) => contrastRatio(oklchToRgb({ ...color, l }), against) >= target;
  if (!ok(darker ? 0 : 1)) return darker ? 0 : 1;
  // Darker: the highest lightness that still passes. Lighter: the lowest.
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    const pass = ok(mid);
    if (darker === pass) lo = mid;
    else hi = mid;
  }
  return darker ? lo : hi;
}

export function hexToHsv(hex: string): Hsv {
  const rgb = parseHex(hex) ?? { r: 0, g: 0, b: 0 };
  const max = Math.max(rgb.r, rgb.g, rgb.b);
  const min = Math.min(rgb.r, rgb.g, rgb.b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === rgb.r) h = ((rgb.g - rgb.b) / d) % 6;
    else if (max === rgb.g) h = (rgb.b - rgb.r) / d + 2;
    else h = (rgb.r - rgb.g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return toHex({ r: f(5), g: f(3), b: f(1) });
}
