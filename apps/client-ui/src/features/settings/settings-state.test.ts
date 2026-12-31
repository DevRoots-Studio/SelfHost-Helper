import { describe, expect, it } from "vitest";
import { appRegistry } from "../../lib/state/registry";
import {
  SECTION_BY_ID,
  SETTINGS_SEARCH,
  openSettings,
  searchSettings,
  settingsAtom,
  settingsGroups,
  showSettingsList,
} from "./settings-state";

describe("settings search", () => {
  it("finds settings by title, section or search terms", () => {
    expect(searchSettings("dark").map((r) => r.id)).toEqual(["theme"]);
    expect(searchSettings("font size").map((r) => r.id)).toEqual(["text-size"]);
    expect(searchSettings("invite code").map((r) => r.id)).toEqual(["invite"]);
    expect(searchSettings("COLOUR").map((r) => r.id)).toContain("accent");
    expect(searchSettings("roles").map((r) => r.id)).toEqual(["roles", "new-role"]);
    expect(searchSettings("wildcard").map((r) => r.id)).toEqual([
      "remote-subdomains",
      "remote-app-pattern",
    ]);
    expect(searchSettings("regex").map((r) => r.id)).toEqual(["remote-app-pattern"]);
  });

  it("returns nothing for an empty or unknown query", () => {
    expect(searchSettings("   ")).toEqual([]);
    expect(searchSettings("zebra")).toEqual([]);
  });

  it("leaves out what the Android app doesn't have", () => {
    const sections = (mobile: boolean) =>
      settingsGroups(mobile).flatMap((g) => g.sections.map((s) => s.id));
    expect(sections(false)).toContain("shortcuts");
    expect(sections(true)).not.toContain("shortcuts");
    expect(sections(false)).toContain("phone-app");
    expect(sections(true)).not.toContain("phone-app");
    expect(sections(true)).toHaveLength(sections(false).length - 2);
    expect(searchSettings("android", false).map((r) => r.id)).toEqual(["phone-app"]);
    expect(searchSettings("android", true)).toEqual([]);
    expect(searchSettings("v0", false).map((r) => r.id)).toContain("v0-import");
    expect(searchSettings("v0", true).map((r) => r.id)).not.toContain("v0-import");
  });

  it("opens on a phone at the list, or straight at a section", () => {
    openSettings();
    expect(appRegistry.get(settingsAtom)).toMatchObject({ open: true, list: true });
    openSettings("members", "invite");
    expect(appRegistry.get(settingsAtom)).toMatchObject({
      list: false,
      section: "members",
      target: "invite",
    });
    showSettingsList();
    expect(appRegistry.get(settingsAtom)).toMatchObject({ list: true, target: null });
  });

  it("points every item at a real section", () => {
    for (const item of SETTINGS_SEARCH) expect(SECTION_BY_ID.has(item.section)).toBe(true);
  });
});
