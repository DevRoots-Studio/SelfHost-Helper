import { describe, expect, it } from "vitest";
import { publicLink } from "./link-state";

describe("publicLink", () => {
  it("is on as soon as one address works", () => {
    expect(publicLink([{ state: "error" }, { state: "secure" }], { state: "off" })).toBe("on");
    expect(publicLink([{ state: "error" }], { state: "online" })).toBe("on");
  });
  it("is under way before it is broken", () => {
    expect(publicLink([{ state: "error" }], { state: "starting" })).toBe("busy");
    expect(publicLink([{ state: "error" }], { state: "off" })).toBe("broken");
  });
  it("is off with no address, or only ones turned off", () => {
    expect(publicLink([], { state: "off" })).toBe("off");
    expect(publicLink([{ state: "off" }], { state: "off" })).toBe("off");
  });
});
