import type { Toolchain } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { currentDriverProblem, driverProblem } from "./driver-problems.js";

type State = Toolchain["capabilities"][number]["state"];

const map = (docker: State | undefined, engine: State | undefined, detail?: string): Toolchain => ({
  checkedAt: 1,
  features: [],
  capabilities: [
    ...(docker ? [{ id: "docker", label: "Docker", state: docker, fixes: [], checkedAt: 1 }] : []),
    ...(engine
      ? [
          {
            id: "docker.engine",
            label: "Docker engine",
            state: engine,
            fixes: [],
            checkedAt: 1,
            detail,
          },
        ]
      : []),
  ],
});

describe("driverProblem", () => {
  it("never blocks native apps", () => {
    expect(driverProblem("native", map(undefined, undefined))).toBeUndefined();
  });

  it("says what is wrong with Docker in plain words", () => {
    expect(driverProblem("docker", map("missing", undefined))).toMatch(/isn't installed/);
    expect(driverProblem("docker", map("available", "missing"))).toBe(
      "Docker isn't running. Start Docker, then deploy again.",
    );
    expect(driverProblem("docker", map("available", "error", "Permission denied"))).toBe(
      "Permission denied",
    );
    expect(driverProblem("docker", map("available", "available"))).toBeUndefined();
    expect(driverProblem("kubernetes", map("available", "available"))).toMatch(/isn't supported/);
  });

  it("checks again before refusing: Docker may have just been started", async () => {
    let refreshed = 0;
    const toolchain = {
      get: async () => map("available", "missing"),
      refresh: async () => {
        refreshed++;
        return map("available", "available");
      },
    };
    expect(await currentDriverProblem("docker", toolchain)).toBeUndefined();
    expect(refreshed).toBe(1);
    expect(await currentDriverProblem("native", toolchain)).toBeUndefined();
    expect(refreshed).toBe(1);
  });
});
