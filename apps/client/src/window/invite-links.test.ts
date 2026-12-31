import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, ipcMain: {} }));
const { inviteLinkFromArgs } = await import("./invite-links.js");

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

  it("accepts tunnel invites, which have no fingerprint", () => {
    const tunnel = "selfhost://join?code=ABCD-EFGH&address=api.shh.example.com";
    expect(inviteLinkFromArgs(["/opt/app/selfhost", tunnel])).toBe(tunnel);
  });
});
