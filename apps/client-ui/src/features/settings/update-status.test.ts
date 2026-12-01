import { describe, expect, it } from "vitest";
import { updateStatusText } from "./update-status";

describe("update status text", () => {
  const now = 1_000_000_000;

  it("says how long ago it last checked", () => {
    expect(updateStatusText({ kind: "idle", checkedAt: now - 3 * 60_000 }, now)).toBe(
      "Up to date · checked 3 minutes ago",
    );
    expect(updateStatusText({ kind: "idle", checkedAt: null }, now)).toBe("Not checked yet");
  });

  it("describes each stage", () => {
    expect(updateStatusText({ kind: "checking" })).toBe("Checking…");
    expect(updateStatusText({ kind: "available", version: "1.2.0", mode: "manual" })).toBe(
      "Version 1.2.0 is available",
    );
    expect(updateStatusText({ kind: "downloading", version: "1.2.0", percent: 42 })).toBe(
      "Downloading version 1.2.0 · 42%",
    );
    expect(updateStatusText({ kind: "ready", version: "1.2.0" })).toBe("Version 1.2.0 is ready");
    expect(updateStatusText({ kind: "error", message: "offline", checkedAt: null })).toBe(
      "Couldn't check for updates: offline",
    );
    expect(updateStatusText({ kind: "unsupported" })).toBe(
      "Updates are checked in installed builds.",
    );
  });
});
