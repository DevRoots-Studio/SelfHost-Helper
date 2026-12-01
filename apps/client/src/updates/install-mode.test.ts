import { describe, expect, it } from "vitest";
import { installMode, releaseUrl } from "./install-mode.js";

describe("install mode", () => {
  it("installs by itself on Windows and from an AppImage", () => {
    expect(installMode("win32", {})).toBe("auto");
    expect(installMode("linux", { APPIMAGE: "/home/me/app.AppImage" })).toBe("auto");
  });

  it("sends people to the release page on macOS and for deb/rpm installs", () => {
    expect(installMode("darwin", {})).toBe("manual");
    expect(installMode("linux", {})).toBe("manual");
    expect(installMode("linux", { APPIMAGE: "" })).toBe("manual");
  });
});

describe("release url", () => {
  it("points at the tag for the version", () => {
    expect(releaseUrl("1.2.3")).toBe(
      "https://github.com/DevRoots-Studio/SelfHost-Helper/releases/tag/v1.2.3",
    );
    expect(releaseUrl("1.2.3-beta.1")).toContain("v1.2.3-beta.1");
  });

  it("refuses anything that isn't a version", () => {
    expect(releaseUrl("../../evil")).toBeNull();
    expect(releaseUrl("1.2.3?x=1")).toBeNull();
  });
});
