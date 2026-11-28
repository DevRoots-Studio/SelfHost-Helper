import { BrowserWindow, ipcMain, nativeTheme, type WebContents } from "electron";
import { IPC } from "./channels.js";

export type ThemePreference = "light" | "dark" | "system";
const PREFERENCES: readonly ThemePreference[] = ["light", "dark", "system"];

/** Height of the custom title bar; the UI uses the same value (--titlebar-height). */
export const TITLEBAR_HEIGHT = 40;

/** Native window-control colours for the current theme (Windows/Linux overlay). */
export function titleBarOverlay(): Electron.TitleBarOverlay {
  return {
    color: "#00000000",
    symbolColor: nativeTheme.shouldUseDarkColors ? "#e5e5e5" : "#3f3f46",
    height: TITLEBAR_HEIGHT,
  };
}

/**
 * The UI's theme choice (ADR-0035) mirrored to the OS: `nativeTheme.themeSource` drives
 * prefers-color-scheme and native chrome, and the window controls are recoloured to match.
 */
export function serveTheme(isTrusted: (sender: WebContents, origin: string) => boolean): void {
  const recolour = () => {
    if (process.platform === "darwin") return;
    for (const window of BrowserWindow.getAllWindows())
      window.setTitleBarOverlay(titleBarOverlay());
  };
  ipcMain.on(IPC.setTheme, (event, preference: unknown) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isTrusted(event.sender, frame.origin)) return;
    if (!PREFERENCES.includes(preference as ThemePreference)) return;
    nativeTheme.themeSource = preference as ThemePreference;
    recolour();
  });
  nativeTheme.on("updated", recolour);
}
