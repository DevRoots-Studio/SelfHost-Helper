import { describe, expect, it } from "vitest";
import {
  formatInviteLink,
  formatWebInviteLink,
  inviteLinkUrl,
  parseInviteLink,
} from "./invite-link.js";

const fingerprint = `SHA256:${"A".repeat(43)}=`;

describe("invite links", () => {
  it("round-trips pinned code, address and fingerprint", () => {
    const link = { code: "ABCD-EFGH-IJKL", address: "box.local:7443", fingerprint };
    const text = formatInviteLink(link);
    expect(text).toMatch(/^selfhost:\/\/join\?code=ABCD-EFGH-IJKL&address=box.local%3A7443/);
    expect(parseInviteLink(`  ${text}\n`)).toEqual(link);
    expect(inviteLinkUrl(link)).toBe("https://box.local:7443");
  });

  it("round-trips CA-verified tunnel links in both selfhost:// and https:// forms", () => {
    const link = { code: "ABCD-EFGH-IJKL", address: "api.shh.example.com" };
    const proto = formatInviteLink(link);
    expect(proto).toBe("selfhost://join?code=ABCD-EFGH-IJKL&address=api.shh.example.com");
    expect(parseInviteLink(proto)).toEqual(link);
    expect(inviteLinkUrl(link)).toBe("https://api.shh.example.com");

    const web = formatWebInviteLink("https://join.shh.example.com", link);
    expect(web).toBe(
      "https://join.shh.example.com/join?code=ABCD-EFGH-IJKL&address=api.shh.example.com",
    );
    expect(parseInviteLink(web)).toEqual(link);
    expect(parseInviteLink(web.replace("/join?", "/?"))).toEqual(link);
  });

  it("accepts IPv6 pinned addresses and rejects broken or unpinned LAN links", () => {
    const v6 = formatInviteLink({ code: "C", address: "[fd7a::1]:7443", fingerprint });
    expect(parseInviteLink(v6)?.address).toBe("[fd7a::1]:7443");
    expect(parseInviteLink("https://example.com")).toBeUndefined();
    expect(parseInviteLink("selfhost://join?code=C&address=box:7443")).toBeUndefined();
    expect(parseInviteLink("selfhost://join?code=C&address=192.168.1.20:7443")).toBeUndefined();
    expect(
      parseInviteLink(formatInviteLink({ code: "C", address: "box", fingerprint })),
    ).toBeUndefined();
    expect(
      parseInviteLink(formatInviteLink({ code: "C", address: "box:1", fingerprint: "nope" })),
    ).toBeUndefined();
  });
});
