import { describe, expect, it } from "vitest";
import { UsageError } from "../core/args.js";
import { generateCompletion, runCompletionCommand } from "./completion.js";
import { testContext } from "./testing.js";

describe("shell completion generator", () => {
  it("generates bash, zsh, fish, and powershell scripts", () => {
    expect(generateCompletion("bash")).toContain("_selfhost_completions");
    expect(generateCompletion("zsh")).toContain("#compdef selfhost");
    expect(generateCompletion("fish")).toContain("complete -c selfhost");
    expect(generateCompletion("powershell")).toContain("Register-ArgumentCompleter");
  });

  it("rejects unknown shells and outputs via command", async () => {
    expect(() => generateCompletion("cmd")).toThrow(UsageError);
    const { ctx, out, cleanup } = testContext({});
    try {
      expect(await runCompletionCommand(ctx, ["pwsh"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Register-ArgumentCompleter");
    } finally {
      cleanup();
    }
  });
});
