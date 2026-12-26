import type { DeploymentState } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { startsSummary } from "./starts";

const summary = (...states: DeploymentState[]) => startsSummary(states.map((state) => ({ state })));

describe("startsSummary", () => {
  it("counts starts that failed or crashed", () => {
    expect(summary("running", "superseded", "stopped")).toBe("The last 3 starts all worked");
    expect(summary("running", "failed", "crashed")).toBe(
      "2 of the last 3 starts failed or crashed",
    );
  });

  it("leaves out the one under way", () => {
    expect(summary("building")).toBe("Its first start is under way");
    expect(summary("building", "running")).toBe("Started once, and it worked");
    expect(summary("failed")).toBe("Its only start so far failed");
  });
});
