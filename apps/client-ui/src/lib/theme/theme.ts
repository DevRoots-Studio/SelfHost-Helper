import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useEffect } from "react";
import { persisted } from "../state/persisted";

export type ThemePreference = "light" | "dark" | "system";
const PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

/** The user's theme choice on this device (ADR-0035). */
export const themePreferenceAtom = persisted<ThemePreference>("theme", "system", (raw) =>
  PREFERENCES.includes(raw as ThemePreference) ? (raw as ThemePreference) : undefined,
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
  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
  }, [resolved]);
  useEffect(() => {
    window.selfhost?.setTheme(preference);
  }, [preference]);
  return null;
}

/**
 * Runs before first paint (inline in the HTML shell) so the window never flashes the wrong
 * theme. Mirrors `themePreferenceAtom`'s storage format.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem("selfhost:theme")||'"system"');var d=p==="dark"||(p!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);if(d)document.documentElement.classList.add("dark")}catch(e){}})()`;
