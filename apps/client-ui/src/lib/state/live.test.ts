import { describe, expect, it } from "vitest";
import { LIVE_IDLE_MS, idlePoll, isLive, setLive } from "./live";

describe("idlePoll", () => {
  it("slows a workspace's idle polls only while its events flow", () => {
    expect(idlePoll("a", 4000)).toBe(4000);
    setLive("a", true);
    expect(isLive("a")).toBe(true);
    expect(idlePoll("a", 4000)).toBe(LIVE_IDLE_MS);
    expect(idlePoll("a", 60_000)).toBe(60_000); // never faster than asked
    expect(idlePoll("b", 4000)).toBe(4000);
    setLive("a", false);
    expect(idlePoll("a", 4000)).toBe(4000);
  });
});
