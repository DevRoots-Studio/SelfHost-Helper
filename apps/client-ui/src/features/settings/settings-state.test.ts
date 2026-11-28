import { describe, expect, it } from "vitest";
import { SECTION_BY_ID, SETTINGS_SEARCH, searchSettings } from "./settings-state";

describe("settings search", () => {
  it("finds settings by title, section or search terms", () => {
    expect(searchSettings("dark").map((r) => r.id)).toEqual(["theme"]);
    expect(searchSettings("font size").map((r) => r.id)).toEqual(["text-size"]);
    expect(searchSettings("invite code").map((r) => r.id)).toEqual(["invite"]);
    expect(searchSettings("COLOUR").map((r) => r.id)).toContain("accent");
    expect(searchSettings("roles").map((r) => r.id)).toEqual(["roles", "new-role"]);
  });

  it("returns nothing for an empty or unknown query", () => {
    expect(searchSettings("   ")).toEqual([]);
    expect(searchSettings("kubernetes")).toEqual([]);
  });

  it("points every item at a real section", () => {
    for (const item of SETTINGS_SEARCH) expect(SECTION_BY_ID.has(item.section)).toBe(true);
  });
});
