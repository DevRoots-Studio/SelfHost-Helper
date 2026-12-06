import { describe, expect, it } from "vitest";
import { pollMinutes, WEBHOOK_ACTIVE_MS } from "./webhook.js";

describe("pollMinutes", () => {
  it("polls at least hourly while a webhook has delivered this week", () => {
    const now = 10 * WEBHOOK_ACTIVE_MS;
    expect(pollMinutes(5, null, now)).toBe(5);
    expect(pollMinutes(5, now - 60_000, now)).toBe(60);
    expect(pollMinutes(120, now - 60_000, now)).toBe(120);
    expect(pollMinutes(5, now - WEBHOOK_ACTIVE_MS - 1, now)).toBe(5);
  });
});
