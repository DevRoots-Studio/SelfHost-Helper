import type { Deployment } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { bands, versionAt } from "./versions";

const deployment = (
  number: number,
  startedAt: number | null,
  finishedAt: number | null,
  state: Deployment["state"] = "stopped",
): Deployment => ({
  id: `d${number}`,
  serviceId: "s",
  number,
  trigger: "manual",
  revision: null,
  state,
  error: null,
  createdAt: startedAt ?? 0,
  startedAt,
  finishedAt,
});

const all = [
  deployment(4, 180, null, "running"),
  deployment(3, 150, 151, "failed"),
  deployment(2, 50, 140),
  deployment(1, 10, 40),
];

describe("bands", () => {
  it("cuts what ran to the period, oldest first", () => {
    expect(bands(all, 100, 200).map((b) => [b.deployment.number, b.from, b.to, b.result])).toEqual([
      [2, 0, 0.4, "worked"],
      [3, 0.5, 0.51, "failed"],
      [4, 0.8, 1, "live"],
    ]);
  });
  it("ends a version where the next one takes over", () => {
    const over = [deployment(2, 50, null, "running"), deployment(1, 0, 60)];
    expect(bands(over, 0, 100).map((b) => [b.from, b.to])).toEqual([
      [0, 0.5],
      [0.5, 1],
    ]);
  });
  it("draws nothing in a period without length", () => {
    expect(bands(all, 100, 100)).toEqual([]);
  });
});

describe("versionAt", () => {
  it("finds what was running, and nothing in between", () => {
    expect(versionAt(all, 100)?.number).toBe(2);
    expect(versionAt(all, 160)).toBeUndefined();
    expect(versionAt(all, 999)?.number).toBe(4);
  });
});
