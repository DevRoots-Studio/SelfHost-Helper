import { BrowserWindow, dialog, ipcMain, type WebContents } from "electron";
import { IPC } from "./channels.js";

/**
 * Native "choose a folder" dialog for adding apps on this computer. Only our window's top frame
 * on the UI origin may ask; the answer is just the chosen path (or null).
 */
export function serveFolderPicker(
  isTrusted: (sender: WebContents, origin: string) => boolean,
): void {
  ipcMain.handle(IPC.pickFolder, async (event): Promise<string | null> => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isTrusted(event.sender, frame.origin)) return null;
    const window = BrowserWindow.fromWebContents(event.sender);
    const options = { title: "Choose your app's folder", properties: ["openDirectory" as const] };
    const result = window
      ? await dialog.showOpenDialog(window, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });
}
