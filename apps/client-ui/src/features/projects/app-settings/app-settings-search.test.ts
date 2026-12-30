import { describe, expect, it } from "vitest";
import {
  APP_SETTINGS_SEARCH,
  appSettingsIndex,
  searchAppSettings,
  type AppSearchContext,
} from "./app-settings-search";
import { APP_SECTION_BY_ID } from "./app-settings-sections";

const everything: AppSearchContext = {
  hasService: true,
  hasPort: true,
  docker: true,
  plan: "start",
  canViewEnv: true,
  canRemove: true,
};
const found = (query: string, ctx = everything) =>
  searchAppSettings(appSettingsIndex(ctx), query).map((r) => r.id);

describe("app settings search", () => {
  it("lands common queries on the right setting", () => {
    expect(found("port")[0]).toBe("port");
    expect(found("PORT")).toEqual(["port"]);
    expect(found("env")[0]).toBe("env");
    expect(found(".env")).toEqual(["env"]);
    expect(found("secrets")).toEqual(["env"]);
    expect(found("start command")).toEqual(["start"]);
    expect(found("npm start")).toEqual(["start"]);
    expect(found("delete")).toEqual(["remove"]);
    expect(found("postgres", { ...everything, canEditEnv: true })).toEqual(["connect-database"]);
    expect(found("postgres", { ...everything, canEditEnv: true, database: true })).toEqual([]);
    expect(found("tunnel", { ...everything, canViewExposure: true })).toEqual(["public-access"]);
    expect(found("subdomain", { ...everything, canViewExposure: true })).toEqual(["public-access"]);
    expect(found("tunnel", { ...everything, canViewExposure: false })).toEqual([]);
    expect(found("uninstall")).toEqual(["remove"]);
    expect(found("memory")[0]).toBe("memory-limit");
    expect(found("docker")).toEqual(["runtime", "cpu-limit", "memory-limit"]);
    expect(found("restart policy")).toEqual(["restarts"]);
    expect(found("boot")).toEqual(["autostart"]);
    expect(found("working directory")).toEqual(["workdir"]);
    expect(found("rename")).toEqual(["name"]);
    expect(found("push to deploy")).toEqual(["git-deploy"]);
    expect(found("branch")).toEqual(["git-deploy"]);
    expect(found("cron")).toEqual(["schedule"]);
    expect(found("nightly")).toEqual(["schedule"]);
  });

  it("returns nothing for an empty or unknown query", () => {
    expect(found("  ")).toEqual([]);
    expect(found("zebra")).toEqual([]);
  });

  it("only offers rows this app shows", () => {
    const ids = (ctx: Partial<AppSearchContext>) =>
      appSettingsIndex({ ...everything, ...ctx }).map((e) => e.id);
    expect(ids({ hasPort: false })).not.toContain("port");
    expect(ids({ docker: false })).not.toContain("cpu-limit");
    expect(ids({ docker: false })).not.toContain("memory-limit");
    expect(ids({ plan: "static" })).toContain("static-output");
    expect(ids({ plan: "static" })).not.toContain("start");
    expect(ids({ plan: "start" })).not.toContain("static-output");
    expect(ids({ plan: "none" })).not.toContain("workdir");
    expect(ids({ canViewEnv: false })).not.toContain("env");
    expect(ids({ canRemove: false })).not.toContain("remove");
    expect(found("port", { ...everything, hasPort: false })).toEqual([]);
    expect(ids({ hasService: false })).not.toContain("git-deploy");
    expect(ids({ hasService: false })).not.toContain("schedule");
    expect(ids({ canViewExposure: true })).toContain("public-access");
    expect(ids({ canViewExposure: true, hasPort: false })).not.toContain("public-access");
  });

  it("points every item at a real section, with unique ids", () => {
    for (const item of APP_SETTINGS_SEARCH) expect(APP_SECTION_BY_ID.has(item.section)).toBe(true);
    const ids = APP_SETTINGS_SEARCH.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
