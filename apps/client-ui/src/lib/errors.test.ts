import { describe, expect, it } from "vitest";
import { errorMessage } from "./errors";

const rpc = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("errorMessage", () => {
  it("keeps the daemon's own explanation of a bad request", () => {
    const text = "Your local changes to the following files would be overwritten by checkout:";
    expect(errorMessage(rpc("BAD_REQUEST", text))).toBe(text);
  });
  it("words a failed schema check for people", () => {
    expect(errorMessage(rpc("BAD_REQUEST", "Input validation failed"))).toBe(
      "Some of the details aren't valid. Check them and try again.",
    );
  });
  it("says the daemon is away when it can't be reached", () => {
    expect(errorMessage(rpc("SERVICE_UNAVAILABLE", "fetch failed"))).toBe(
      "The daemon isn't running or can't be reached.",
    );
  });
});
