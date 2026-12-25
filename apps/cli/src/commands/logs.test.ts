import { describe, expect, it } from "vitest";
import { runLogsCommand } from "./logs.js";
import { testContext } from "./testing.js";

describe("logs command", () => {
  it("prints recent logs, exports paged logs, and reads retention", async () => {
    let exportCalls = 0;
    const { ctx, out, cleanup } = testContext({
      projects: {
        list: async () => [
          {
            id: "p1",
            name: "api",
            slug: "api",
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
                kind: "api",
                driver: "native",
                source: { type: "localPath", path: "/app" },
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
      services: {
        logs: async () => ({
          lines: [
            { ts: 1000, stream: "stdout" as const, text: "Listening on 41000" },
            { ts: 1001, stream: "stderr" as const, text: "warn: slow query" },
          ],
          cursor: "c1",
        }),
        exportLogs: async () => {
          exportCalls++;
          return exportCalls === 1
            ? { text: "page1\n", cursor: "p1", done: false }
            : { text: "page2\n", cursor: "p2", done: true };
        },
      },
      logs: {
        retention: async () => ({ maxAgeDays: 14, maxSizeMb: 1024 }),
      },
    });

    try {
      expect(await runLogsCommand(ctx, ["api"])).toBe(0);
      expect(out.lines).toEqual(["Listening on 41000", "warn: slow query"]);

      out.lines.length = 0;
      expect(await runLogsCommand(ctx, ["export", "api"])).toBe(0);
      expect(out.lines.join("\n")).toBe("page1\npage2");

      out.lines.length = 0;
      expect(await runLogsCommand(ctx, ["retention"])).toBe(0);
      expect(out.lines.join("\n")).toContain("14 days");
    } finally {
      cleanup();
    }
  });
});
