import { app, Menu, type MenuItemConstructorOptions } from "electron";

/**
 * A minimal application menu. Electron's default menu binds Ctrl/⌘+W (close window) and
 * Ctrl/⌘+R (reload), which the code editor needs for closing tabs and which would otherwise lose
 * unsaved edits. macOS keeps the app and Edit menus (copy/paste go through them); Windows and
 * Linux have no visible menu, and Chromium handles editing keys itself.
 */
export function installAppMenu(): void {
  const dev = !app.isPackaged;
  const view: MenuItemConstructorOptions = {
    label: "View",
    submenu: [
      ...(dev ? [{ role: "toggleDevTools" as const }] : []),
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  };
  if (process.platform === "darwin") {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: "appMenu" },
        { role: "editMenu" },
        view,
        { label: "Window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
      ]),
    );
    return;
  }
  // Hidden, but its accelerators still work (zoom, dev tools in development).
  Menu.setApplicationMenu(Menu.buildFromTemplate([view]));
}
