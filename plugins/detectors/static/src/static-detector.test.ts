import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { staticDetector } from "./static-detector.js";

const detect = (...paths: string[]) =>
  staticDetector.detect(memorySnapshot(Object.fromEntries(paths.map((p) => [p, ""]))));

describe("static detector", () => {
  it("serves a root index.html as is", async () => {
    const detection = await detect("index.html", "style.css");
    expect(detection).toMatchObject({ confidence: 0.9, specificity: 1 });
    expect(detection?.plan).toMatchObject({ staticOutput: ".", install: [], build: [], ports: [] });
    expect(detection?.plan.start).toBeUndefined();
  });

  it("finds a site in a conventional folder", async () => {
    const detection = await detect("README.md", "public/index.html");
    expect(detection).toMatchObject({ confidence: 0.6, plan: { staticOutput: "public" } });
  });

  it("defers to a build system and ignores folders without a page", async () => {
    expect((await detect("index.html", "package.json"))?.confidence).toBe(0.2);
    expect(await detect("README.md", "src/index.html")).toBeNull();
  });
});
