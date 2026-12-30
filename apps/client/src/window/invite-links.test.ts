import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, ipcMain: {} }));
const { InviteLinkInbox, inviteLinkFromArgs, normalizeInviteLink } =
  await import("./invite-links.js");

const fingerprint = `SHA256:${"A".repeat(43)}=`;
const link = `selfhost://join?code=ABCD-EFGH&address=box.example.com%3A7443&fingerprint=${encodeURIComponent(fingerprint)}`;

describe("invite links that open the app", () => {
  it("finds the link among Electron's arguments", () => {
    expect(inviteLinkFromArgs(["/opt/app/selfhost", "--no-sandbox", link])).toBe(link);
    expect(inviteLinkFromArgs(["/opt/app/selfhost", "."])).toBeUndefined();
  });

  it("ignores anything that isn't a whole, valid invite", () => {
    expect(inviteLinkFromArgs(["selfhost://join?code=ABCD"])).toBeUndefined();
    expect(inviteLinkFromArgs(["selfhost://something-else"])).toBeUndefined();
    expect(inviteLinkFromArgs(["https://example.com/?selfhost://join"])).toBeUndefined();
  });

  it("accepts the join/? form some handlers produce", () => {
    expect(normalizeInviteLink(link.replace("join?", "join/?"))).toBe(link);
  });

  it("accepts tunnel invite links without fingerprint and https join links", () => {
    const tunnelProto = "selfhost://join?code=ABCD-EFGH&address=api.shh.example.com";
    const tunnelWeb =
      "https://join.shh.example.com/join?code=ABCD-EFGH&address=api.shh.example.com";
    expect(normalizeInviteLink(tunnelProto)).toBe(tunnelProto);
    expect(normalizeInviteLink(tunnelWeb)).toBe(tunnelWeb);
    expect(inviteLinkFromArgs(["/opt/app/selfhost", tunnelProto])).toBe(tunnelProto);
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
