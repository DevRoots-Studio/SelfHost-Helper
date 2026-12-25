import { describe, expect, it } from "vitest";
import { runFilesCommand } from "./files.js";
import { testContext } from "./testing.js";

describe("files command", () => {
  it("lists directory entries, reads files, and searches", async () => {
    const { ctx, out, cleanup } = testContext({
      projects: {
        list: async () => [
          {
            id: "p1",
            name: "web",
            slug: "web",
            description: null,
            color: null,
            icon: null,
            categoryId: null,
            createdAt: 1,
            updatedAt: 1,
            services: [
              {
                id: "s1",
                projectId: "p1",
                name: "app",
                kind: "web",
                driver: "native",
                source: { type: "localPath", path: "/web" },
                plan: null,
                restartPolicy: "on-failure",
                autoStart: false,
                limits: { cpus: null, memoryMb: null },
                port: 41000,
                url: null,
                status: "running",
                latestDeployment: null,
              },
            ],
          },
        ],
      },
      files: {
        list: async () => ({
          path: "",
          entries: [
            { name: "src", path: "src", kind: "directory" as const, size: 0, modifiedAt: 1000 },
            {
              name: "index.ts",
              path: "index.ts",
              kind: "file" as const,
              size: 42,
              modifiedAt: 1000,
            },
          ],
        }),
        read: async () => ({
          path: "index.ts",
          content: "console.log('hi')\n",
          binary: false,
          tooLarge: false,
          size: 18,
          modifiedAt: 1000,
        }),
        search: async () => ({
          matches: [
            {
              path: "index.ts",
              line: 1,
              column: 12,
              length: 4,
              preview: "console.log('hi')",
              ranges: [[12, 16]],
            },
          ],
          truncated: false,
          engine: "ripgrep" as const,
        }),
      },
    });

    try {
      expect(await runFilesCommand(ctx, ["ls", "web"])).toBe(0);
      expect(out.lines.join("\n")).toContain("src/");
      expect(out.lines.join("\n")).toContain("index.ts");

      out.lines.length = 0;
      expect(await runFilesCommand(ctx, ["cat", "web", "index.ts"])).toBe(0);
      expect(out.lines).toEqual(["console.log('hi')"]);

      out.lines.length = 0;
      expect(await runFilesCommand(ctx, ["search", "web", "hi"])).toBe(0);
      expect(out.lines[0]).toBe("index.ts:1:13: console.log('hi')");
    } finally {
      cleanup();
    }
  });
});
