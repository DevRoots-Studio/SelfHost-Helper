import { describe, expect, it } from "vitest";
import { stepHint } from "./step-hints.js";

const failedPuma = [
  "Installing puma 6.6.0 with native extensions",
  "Gem::Ext::BuildError: ERROR: Failed to build gem native extension.",
  "'make' is not recognized as an internal or external command,",
];

describe("stepHint", () => {
  it("says how to get a compiler when a Ruby gem can't build on Windows", () => {
    const hint = stepHint({ runtime: "ruby", platform: "win32", lines: failedPuma });
    expect(hint).toMatch(/MSYS2/);
    expect(hint).toMatch(/mingw-w64-ucrt-x86_64-toolchain/);
    expect(hint).not.toMatch(/\.$/);
  });

  it("stays quiet elsewhere: other systems, other runtimes, other failures", () => {
    expect(stepHint({ runtime: "ruby", platform: "linux", lines: failedPuma })).toBeUndefined();
    expect(stepHint({ runtime: "node", platform: "win32", lines: failedPuma })).toBeUndefined();
    expect(
      stepHint({ runtime: "ruby", platform: "win32", lines: ["Could not find gem 'rails'"] }),
    ).toBeUndefined();
  });
});
