import { describe, expect, it, vi } from "vitest";
import { InviteLinkInbox, normalizeInviteLink } from "./invite-inbox.js";

const fingerprint = `SHA256:${"A".repeat(43)}=`;
const link = `selfhost://join?code=ABCD-EFGH&address=box.example.com%3A7443&fingerprint=${encodeURIComponent(fingerprint)}`;

describe("invite links that open the app", () => {
  it("accepts the join/? form some handlers produce", () => {
    expect(normalizeInviteLink(link.replace("join?", "join/?"))).toBe(link);
  });

  it("accepts tunnel invite links without fingerprint and https join links", () => {
    const tunnelProto = "selfhost://join?code=ABCD-EFGH&address=api.shh.example.com";
    const tunnelWeb =
      "https://join.shh.example.com/join?code=ABCD-EFGH&address=api.shh.example.com";
    expect(normalizeInviteLink(tunnelProto)).toBe(tunnelProto);
    expect(normalizeInviteLink(tunnelWeb)).toBe(tunnelWeb);
  });

  it("keeps the latest link until the page takes it, then forgets it", () => {
    const inbox = new InviteLinkInbox();
    const notify = vi.fn();
    inbox.onOffer(notify);
    expect(inbox.offer("not a link")).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    expect(inbox.offer(link)).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(inbox.take()).toBe(link);
    expect(inbox.take()).toBeNull();
  });
});
