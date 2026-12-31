import { parseInviteLink } from "@selfhost/contracts";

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
 * page existed isn't lost.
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
