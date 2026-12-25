import { describe, expect, it } from "vitest";
import { runExamplesCommand } from "./events.js";
import { testContext } from "./testing.js";

describe("examples / onboarding command", () => {
  it("lists built-in examples and starts one", async () => {
    let startedExample = "";
    const { ctx, out, cleanup } = testContext({
      onboarding: {
        start: async ({ example }: { example: string }) => {
          startedExample = example;
          return { done: false, projectId: "prj-ex-1" };
        },
        complete: async () => ({ done: true, projectId: null }),
      },
    });

    try {
      expect(await runExamplesCommand(ctx, ["list"])).toBe(0);
      expect(out.lines.join("\n")).toContain("static/plain-html");

      out.lines.length = 0;
      expect(await runExamplesCommand(ctx, ["start", "static/plain-html"])).toBe(0);
      expect(startedExample).toBe("static/plain-html");
      expect(out.lines.join("\n")).toContain("prj-ex-1");
    } finally {
      cleanup();
    }
  });
});
