import { parseInviteLink } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ClipboardPasteIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, SwapLabel } from "../../components/ui";
import { connectionsAtom } from "../../lib/broker/atoms";
import { isMobileApp } from "../../lib/device/phone";
import { connectBroker } from "../../lib/broker/connect";
import { refresh } from "../../lib/state/registry";
import { useAction } from "../../lib/state/use-action";
import { INVITE_LINK_EVENT, inviteLinkIn } from "./invite-links";

/**
 * Join a workspace on another computer with the invite link someone sent (ADR-0008). The link
 * carries the address and the key to trust, so there's nothing else to type but a name.
 */
export function JoinWorkspace({ initialLink }: { initialLink?: string } = {}) {
  const navigate = useNavigate();
  const mobile = isMobileApp();
  const nameInput = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(initialLink ?? "");
  // A link clicked while this form is open replaces whatever was typed.
  useEffect(() => {
    const onLink = (event: Event) => {
      const clicked = (event as CustomEvent<unknown>).detail;
      if (typeof clicked === "string" && parseInviteLink(clicked)) setLink(clicked);
    };
    window.addEventListener(INVITE_LINK_EVENT, onLink);
    return () => window.removeEventListener(INVITE_LINK_EVENT, onLink);
  }, []);
  const [displayName, setDisplayName] = useState("");
  const [pasteFailed, setPasteFailed] = useState(false);
  const invite = parseInviteLink(link);
  const join = useAction(async () => {
    const connection = await (
      await connectBroker()
    ).connections.join({ link: link.trim(), displayName: displayName.trim() });
    refresh(connectionsAtom);
    await navigate({ to: "/w/$connectionId", params: { connectionId: connection.id } });
  });

  const readClipboard = window.selfhost?.readClipboard;
  const paste = async () => {
    const text = (await readClipboard?.())?.trim();
    // A shared message often has words around the link.
    const found = text && (inviteLinkIn(text) ?? text);
    setPasteFailed(!found);
    if (!found) return;
    setLink(found);
    if (parseInviteLink(found)) nameInput.current?.focus();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // A phone's keyboard would cover the answer.
    if (mobile) (document.activeElement as HTMLElement | null)?.blur();
    void join.run();
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 border-t border-border pt-5 phone:border-t-0 phone:pt-0"
    >
      <p className="text-sm text-muted-foreground">
        {initialLink && link === initialLink
          ? "You opened an invite link. Add your name to join."
          : mobile
            ? "Paste an invite link. To make one, open Settings → Members on the computer and invite yourself or ask the owner to."
            : "Someone invited you to their workspace? Paste the link they sent."}
      </p>
      <Field
        label="Invite link"
        description={
          invite
            ? invite.fingerprint
              ? `Connects to ${invite.address}, and only to the computer that made the link.`
              : `Connects to ${invite.address} over verified HTTPS.`
            : "Paste the https:// or selfhost://join link you were sent."
        }
      >
        <div className="flex gap-2">
          <Input
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setPasteFailed(false);
            }}
            placeholder={
              mobile
                ? "https://…/join?code=…"
                : "https://join.example.com/join?code=… or selfhost://join?code=…"
            }
            className="font-mono"
            type="url"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            required
          />
          {readClipboard && (
            <Button
              type="button"
              variant="outline"
              className="touch:h-12.5"
              onClick={() => void paste()}
            >
              <ClipboardPasteIcon />
              Paste
            </Button>
          )}
        </div>
      </Field>
      {pasteFailed && (
        <Alert tone="info">There's no text on the clipboard. Copy the link first.</Alert>
      )}
      {link.trim() && !invite && (
        <Alert tone="warning">That doesn't look like a whole invite link. Copy it again.</Alert>
      )}
      <Field label="Your name" description="Shown to the people in that workspace.">
        <Input
          ref={nameInput}
          autoComplete="name"
          autoCapitalize="words"
          enterKeyHint="go"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="e.g. Sam"
          maxLength={100}
          required
          // Opened from a clicked link: the name is all that's left to fill in.
          autoFocus={!!initialLink}
        />
      </Field>
      {join.error && <Alert tone="error">{join.error}</Alert>}
      <Button
        type="submit"
        // On a computer, setting it up is the first thing to do; on a phone, this is.
        variant={mobile ? "default" : "outline"}
        disabled={!invite || !displayName.trim() || join.pending}
      >
        <SwapLabel
          show={join.pending ? "Joining…" : "Join workspace"}
          all={["Join workspace", "Joining…"]}
        />
      </Button>
    </form>
  );
}
