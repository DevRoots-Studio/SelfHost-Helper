import { ipcMain, type WebContents } from "electron";
import type { Updater } from "../updates/updates.js";
import { IPC } from "./channels.js";

/**
 * Update status for the Settings row and the update toasts. Only our window's top frame on the UI
 * origin may ask; the page never sends a URL or path, so there is nothing else to validate.
 */
export function serveUpdates(
  updater: Updater,
  isTrusted: (sender: WebContents, origin: string) => boolean,
  mainWindow: () => WebContents | undefined,
): void {
  const trusted = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => {
    const frame = event.senderFrame;
    return !!frame && frame.parent === null && isTrusted(event.sender, frame.origin);
  };
  ipcMain.handle(IPC.updatesState, (event) => (trusted(event) ? updater.state() : null));
  ipcMain.handle(IPC.updatesCheck, (event) => (trusted(event) ? updater.check() : null));
  ipcMain.on(IPC.updatesInstall, (event) => {
    if (trusted(event)) updater.install();
  });
  updater.onChange((state) => {
    const target = mainWindow();
    if (target && !target.isDestroyed()) target.send(IPC.updatesChanged, state);
  });
}
