import type { Category, Project } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { buildGroups, planImport } from "./sidebar-state";

const category = (id: string, name = id): Category => ({
  id,
  name,
  color: null,
  sortOrder: 0,
  createdAt: 1,
});
const project = (id: string, categoryId: string | null = null) =>
  ({ id, categoryId }) as unknown as Project;

describe("buildGroups", () => {
  it("puts each app in its group, in the app list's order, folded per device", () => {
    const groups = buildGroups(
      [category("g1"), category("g2")],
      [project("a", "g2"), project("b"), project("c", "g2"), project("d", "g1")],
      ["g2"],
    );
    expect(groups.map((g) => [g.id, g.projectIds, g.collapsed])).toEqual([
      ["g1", ["d"], false],
      ["g2", ["a", "c"], true],
    ]);
  });
});

describe("planImport", () => {
  it("reuses groups with the same name and only moves apps that aren't grouped yet", () => {
    const steps = planImport(
      [
        { name: "Sites", color: "indigo", projectIds: ["a", "b", "gone"] },
        { name: " Tools ", projectIds: ["a", "c"] },
      ],
      [category("g1", "sites")],
      [project("a"), project("b", "g9"), project("c")],
    );
    expect(steps).toEqual([
      { name: "Sites", color: "indigo", existingId: "g1", projectIds: ["a"] },
      // "a" went to the first group; "b" was already grouped on the engine.
      { name: "Tools", color: null, existingId: null, projectIds: ["c"] },
    ]);
  });
});
