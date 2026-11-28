import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { ACCENTS, type Accent } from "../palette";
import { persisted } from "../state/persisted";

export type ThemePreference = "light" | "dark" | "system";
const PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

/** The user's theme choice on this device (ADR-0035). */
export const themePreferenceAtom = persisted<ThemePreference>("theme", "system", (raw) =>
  PREFERENCES.includes(raw as ThemePreference) ? (raw as ThemePreference) : undefined,
);

/** Accent color for buttons, links and focus rings, per device. */
export const accentAtom = persisted<Accent>("accent", "indigo", (raw) =>
  ACCENTS.includes(raw as Accent) ? (raw as Accent) : undefined,
);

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

/** Applies the theme to the document and tells the desktop app, so native chrome matches. */
export function ThemeController(): null {
  const preference = useAtomValue(themePreferenceAtom);
  const resolved = useAtomValue(resolvedThemeAtom);
  const accent = useAtomValue(accentAtom);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
  }, [resolved]);
  useEffect(() => {
    if (accent === "indigo") delete document.documentElement.dataset.accent;
    else document.documentElement.dataset.accent = accent;
  }, [accent]);
  useEffect(() => {
    window.selfhost?.setTheme(preference);
  }, [preference]);
  return null;
}

/**
 * Runs before first paint (inline in the HTML shell) so the window never flashes the wrong
 * theme or accent. Mirrors the storage format of the atoms above.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var r=document.documentElement;var p=JSON.parse(localStorage.getItem("selfhost:theme")||'"system"');var d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);if(d)r.classList.add("dark");var a=JSON.parse(localStorage.getItem("selfhost:accent")||'"indigo"');if(typeof a==="string"&&/^[a-z]+$/.test(a)&&a!=="indigo")r.dataset.accent=a}catch(e){}})()`;
