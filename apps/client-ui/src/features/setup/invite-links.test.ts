import { describe, expect, it } from "vitest";
import { inviteLinkIn } from "./invite-links";

const WEB = "https://join.example.com/join?code=ABCD-EFGH-JKLM&address=api.example.com";
const APP = "selfhost://join?code=ABCD-EFGH-JKLM&address=api.example.com";

describe("inviteLinkIn", () => {
  it("takes the invite out of a whole message", () => {
    expect(inviteLinkIn(`Hi! Join us here: ${WEB}. See you`)).toBe(WEB);
    expect(inviteLinkIn(`https://example.com/news and ${APP}`)).toBe(APP);
  });

  it("finds nothing in other text", () => {
    expect(inviteLinkIn("")).toBeNull();
    expect(inviteLinkIn("https://example.com")).toBeNull();
  });
});
