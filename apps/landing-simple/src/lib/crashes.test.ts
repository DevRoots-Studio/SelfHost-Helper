import { expect, it } from "vitest";
import { restartDelay } from "./crashes";

it("waits twice as long after each crash, then stops trying after five in a minute", () => {
  const at = [0, 1000, 2000, 3000, 4000];
  expect(at.map((now, i) => restartDelay(at.slice(0, i + 1), now))).toEqual([1, 2, 4, 8, null]);
});

it("forgets crashes from more than a minute ago", () => {
  expect(restartDelay([0, 100_000], 100_000)).toBe(1);
});
