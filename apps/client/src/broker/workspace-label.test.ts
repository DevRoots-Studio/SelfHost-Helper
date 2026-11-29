import { describe, expect, it } from "vitest";
import { workspaceLabel } from "./broker.js";

describe("workspaceLabel", () => {
  it("drops the .local macOS adds to computer names", () => {
    expect(workspaceLabel("Sams-MacBook-Pro.local")).toBe("Sams-MacBook-Pro");
    expect(workspaceLabel("  build-box  ")).toBe("build-box");
  });

  it("shortens very long names", () => {
    const long = `${"a".repeat(80)}.local`;
    const label = workspaceLabel(long);
    expect(label).toHaveLength(60);
    expect(label.endsWith("…")).toBe(true);
  });
});
