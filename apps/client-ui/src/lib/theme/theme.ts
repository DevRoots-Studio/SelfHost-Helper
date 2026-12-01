import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { persisted } from "../state/persisted";
import { parseHex } from "./color";
import {
  BUILT_IN_THEMES,
  DEFAULT_CONTRAST,
  DEFAULT_THEME_ID,
  THEME_VARIABLES,
  deriveThemeVariables,
  type ThemeDefinition,
} from "./themes";
import {
  DEFAULT_TYPOGRAPHY,
  loadTypographyFonts,
  parseTypography,
  typographyVariables,
} from "./typography";

export type ThemePreference = "light" | "dark" | "system";
const PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

/** Light, dark or follow the system, on this device (ADR-0035). */
export const themePreferenceAtom = persisted<ThemePreference>("theme", "system", (raw) =>
  PREFERENCES.includes(raw as ThemePreference) ? (raw as ThemePreference) : undefined,
);

/** The selected theme (built-in or custom), on this device. */
export const themeIdAtom = persisted<string>("theme-id", DEFAULT_THEME_ID, (raw) =>
  typeof raw === "string" && raw.length <= 64 ? raw : undefined,
);

const isColors = (v: unknown): boolean => {
  const c = v as { canvas?: unknown; accent?: unknown } | null;
  return (
    !!c &&
    typeof c.canvas === "string" &&
    typeof c.accent === "string" &&
    parseHex(c.canvas) !== null &&
    parseHex(c.accent) !== null
  );
};

/** Themes people made on this device. */
export const customThemesAtom = persisted<ThemeDefinition[]>("custom-themes", [], (raw) =>
  Array.isArray(raw)
    ? raw.filter(
        (t): t is ThemeDefinition =>
          !!t &&
          typeof t.id === "string" &&
          typeof t.name === "string" &&
          isColors(t.light) &&
          isColors(t.dark),
      )
    : undefined,
);

/** 50–150: how far apart surfaces, borders and text are. 100 = as designed. */
export const contrastAtom = persisted<number>("contrast", DEFAULT_CONTRAST, (raw) =>
  typeof raw === "number" && raw >= 50 && raw <= 150 ? raw : undefined,
);

export const typographyAtom = persisted("typography", DEFAULT_TYPOGRAPHY, parseTypography);

/** Whether the OS (or Electron's nativeTheme) currently prefers dark. */
const systemDarkAtom = Atom.make((get) => {
  const query = window.matchMedia("(prefers-color-scheme: dark)");
  const onChange = () => get.setSelf(query.matches);
  query.addEventListener("change", onChange);
  get.addFinalizer(() => query.removeEventListener("change", onChange));
  return query.matches;
});

export const resolvedThemeAtom = Atom.make((get): "light" | "dark" => {
  const preference = get(themePreferenceAtom);
  return preference === "system" ? (get(systemDarkAtom) ? "dark" : "light") : preference;
});

export const allThemesAtom = Atom.make((get): readonly ThemeDefinition[] => [
  ...BUILT_IN_THEMES,
  ...get(customThemesAtom),
]);

export const activeThemeAtom = Atom.make((get): ThemeDefinition => {
  const id = get(themeIdAtom);
  return get(allThemesAtom).find((t) => t.id === id) ?? BUILT_IN_THEMES[0]!;
});

/** Where the computed variables are kept so the boot script can paint them before React runs. */
const BOOT_KEY = "selfhost:theme-vars";

/** The CSS variables to set on <html> for a theme, mode and contrast (empty = stylesheet defaults). */
export function themeVariables(
  theme: ThemeDefinition,
  mode: "light" | "dark",
  contrast: number,
): Record<string, string> {
  if (theme.id === DEFAULT_THEME_ID && contrast === DEFAULT_CONTRAST) return {};
  return deriveThemeVariables(theme[mode], contrast).vars;
}

/** Applies theme, colors and fonts to the document and tells the desktop app the color scheme. */
export function ThemeController(): null {
  const preference = useAtomValue(themePreferenceAtom);
  const resolved = useAtomValue(resolvedThemeAtom);
  const theme = useAtomValue(activeThemeAtom);
  const contrast = useAtomValue(contrastAtom);
  const typography = useAtomValue(typographyAtom);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", resolved === "dark");
    const vars = themeVariables(theme, resolved, contrast);
    for (const name of THEME_VARIABLES) root.style.removeProperty(name);
    for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
    let cancelled = false;
    // Fonts are applied once their CSS is loaded, so choosing one never flashes the fallback.
    void loadTypographyFonts(typography).then(() => {
      if (cancelled) return;
      const fonts = typographyVariables(typography);
      for (const [name, value] of Object.entries(fonts)) root.style.setProperty(name, value);
      try {
        localStorage.setItem(BOOT_KEY, JSON.stringify({ ...vars, ...fonts }));
      } catch {
        // only affects the first frame next time
      }
    });
    return () => {
      cancelled = true;
    };
  }, [resolved, theme, contrast, typography]);

  useEffect(() => {
    window.selfhost?.setTheme(preference);
  }, [preference]);
  return null;
}

/**
 * Runs before first paint (inline in the HTML shell) so the window never flashes the wrong
 * theme: sets the dark class and the last applied theme and font variables.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var r=document.documentElement;var p=JSON.parse(localStorage.getItem("selfhost:theme")||'"system"');var d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);if(d)r.classList.add("dark");var v=JSON.parse(localStorage.getItem("${BOOT_KEY}")||"{}");for(var k in v){if(/^(--[a-z-]+|font-size)$/.test(k)&&typeof v[k]==="string")r.style.setProperty(k,v[k])}}catch(e){}})()`;
