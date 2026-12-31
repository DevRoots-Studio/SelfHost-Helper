import path from "node:path";
import { normalizeInviteLink, type InviteLinkInbox } from "@selfhost/client-sdk/broker-host";
import { app, ipcMain, type WebContents } from "electron";
import { IPC } from "../ipc/channels.js";

export const PROTOCOL = "selfhost";

/**
 * The invite link in a command line, if any. Windows and Linux start the app (or hand a running
 * one, in `second-instance`) the clicked `selfhost://` URL as an argument. Anything that isn't a
 * whole, valid invite link is ignored: it comes from outside the app.
 */
export function inviteLinkFromArgs(argv: readonly string[]): string | undefined {
  for (const arg of argv) {
    const link = normalizeInviteLink(arg);
    if (link) return link;
  }
  return undefined;
}

/** Serve `take` to our window only. */
export function serveInviteLinks(
  inbox: InviteLinkInbox,
  isTrusted: (sender: WebContents, origin: string) => boolean,
): void {
  ipcMain.handle(IPC.takeInviteLink, (event) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isTrusted(event.sender, frame.origin)) return null;
    return inbox.take();
  });
}

/**
 * Make this app the handler for `selfhost://` links. Packaged builds always register. A
 * development build only does when `SELFHOST_REGISTER_PROTOCOL=1`, so test runs and walkthroughs
 * don't make a throwaway Electron the system's handler. On Linux the OS also needs a .desktop
 * file declaring `x-scheme-handler/selfhost`, which packaging adds.
 */
export function registerProtocolClient(): boolean {
  if (app.isPackaged) return app.setAsDefaultProtocolClient(PROTOCOL);
  if (process.env.SELFHOST_REGISTER_PROTOCOL !== "1") return false;
  // Development: Electron runs the app folder given as its first argument.
  return app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [
    path.resolve(process.argv[1] ?? "."),
  ]);
}
