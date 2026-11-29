import path from "node:path";
import { parseInviteLink } from "@selfhost/contracts";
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

/**
 * A clicked link as the app works with it, or undefined if it isn't a valid invite. Some browsers
 * and OS handlers turn `selfhost://join?…` into `selfhost://join/?…` on the way.
 */
export function normalizeInviteLink(url: string): string | undefined {
  const trimmed = url.trim().replace(/^selfhost:\/\/join\/\?/i, "selfhost://join?");
  return parseInviteLink(trimmed) ? trimmed : undefined;
}

/**
 * Holds the last invite link that opened the app until the page takes it. The page asks once it
 * has loaded, and again whenever it's told a new one arrived, so a link that came before the
 * window existed isn't lost.
 */
export class InviteLinkInbox {
  #pending: string | undefined;
  #notify: (() => void) | undefined;

  /** Called with the URL from the command line or the OS; ignores anything that isn't a link. */
  offer(url: string | undefined): boolean {
    const link = url && normalizeInviteLink(url);
    if (!link) return false;
    this.#pending = link;
    this.#notify?.();
    return true;
  }

  take(): string | null {
    const link = this.#pending ?? null;
    this.#pending = undefined;
    return link;
  }

  /** Tell the page a link is waiting (it then calls `take`). */
  onOffer(notify: () => void): void {
    this.#notify = notify;
  }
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
