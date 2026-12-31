import { parseInviteLink } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

/** Window event carrying each clicked link, for a Join form that's already open. */
export const INVITE_LINK_EVENT = "selfhost:invite-link";

/** The first invite link in a text, e.g. a whole chat message; null if there's none. */
export function inviteLinkIn(text: string): string | null {
  const links = text.match(/\b(?:https|selfhost):\/\/[^\s<>"']+/gi) ?? [];
  return links.map((l) => l.replace(/[.,;:!?)\]]+$/, "")).find((l) => parseInviteLink(l)) ?? null;
}

/**
 * Clicked `selfhost://join` links (ADR-0008): the app around the page keeps the link that opened it, and
 * this takes it, now and whenever another arrives, and opens the start screen with the Join form
 * filled in. Rendered once, in the root.
 */
export function InviteLinkListener() {
  const navigate = useNavigate();
  useEffect(() => {
    const bridge = window.selfhost;
    if (!bridge?.takeInviteLink) return;
    let active = true;
    const take = async () => {
      const link = await bridge.takeInviteLink!();
      // Checked here too: it came from outside the app.
      if (!active || !link || !parseInviteLink(link)) return;
      await navigate({ to: "/", search: { choose: true, join: link } });
      // An open form takes it too, even when the link (and so the URL) is the same as before.
      window.dispatchEvent(new CustomEvent(INVITE_LINK_EVENT, { detail: link }));
    };
    bridge.onInviteLink?.(() => void take());
    void take();
    return () => {
      active = false;
    };
  }, [navigate]);
  return null;
}
