import { describe, expect, it } from "vitest";
import { defaultDataDir } from "./data-dir.js";

describe("defaultDataDir", () => {
  it("honours SELFHOST_DATA_DIR on every platform", () => {
    expect(
      defaultDataDir({
        platform: "linux",
        env: { SELFHOST_DATA_DIR: "/srv/sh" },
        homedir: "/home/a",
      }),
    ).toBe("/srv/sh");
  });

  it("uses APPDATA on Windows", () => {
    expect(
      defaultDataDir({
        platform: "win32",
        env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" },
        homedir: "C:\\Users\\a",
      }),
    ).toBe("C:\\Users\\a\\AppData\\Roaming\\SelfHost Helper\\daemon");
  });

  it("falls back to the home directory when APPDATA is unset", () => {
    expect(defaultDataDir({ platform: "win32", env: {}, homedir: "C:\\Users\\a" })).toBe(
      "C:\\Users\\a\\AppData\\Roaming\\SelfHost Helper\\daemon",
    );
  });

  it("uses Application Support on macOS", () => {
    expect(defaultDataDir({ platform: "darwin", env: {}, homedir: "/Users/a" })).toBe(
      "/Users/a/Library/Application Support/SelfHost Helper/daemon",
    );
  });

  it("uses XDG_DATA_HOME with a ~/.local/share fallback elsewhere", () => {
    expect(
      defaultDataDir({ platform: "linux", env: { XDG_DATA_HOME: "/x" }, homedir: "/home/a" }),
    ).toBe("/x/selfhost-helper/daemon");
    expect(defaultDataDir({ platform: "linux", env: {}, homedir: "/home/a" })).toBe(
      "/home/a/.local/share/selfhost-helper/daemon",
    );
  });
});
