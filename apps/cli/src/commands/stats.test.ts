import { describe, expect, it } from "vitest";
import { runStatsCommand } from "./stats.js";
import { testContext } from "./testing.js";

const oneApp = [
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
        kind: "api" as const,
        driver: "native" as const,
        source: { type: "localPath" as const, path: "/app" },
        plan: null,
        restartPolicy: "on-failure" as const,
        autoStart: false,
        limits: { cpus: null, memoryMb: null },
        port: 41000,
        url: null,
        status: "running" as const,
        latestDeployment: null,
      },
    ],
  },
];

describe("stats command", () => {
  it("renders live stats and historical rollups", async () => {
    const { ctx, out, cleanup } = testContext({
      projects: { list: async () => oneApp },
      stats: {
        get: async () => ({
          running: true,
          pid: 1234,
          startedAt: Date.now() - 60_000,
          restarts: 0,
          processes: 2,
          cpu: 12.5,
          memory: 64 * 1024 * 1024,
          history: [
            { t: 1, cpu: 10, memory: 60 * 1024 * 1024 },
            { t: 2, cpu: 12.5, memory: 64 * 1024 * 1024 },
          ],
          intervalMs: 2000,
          host: { cores: 8, memory: 16 * 1024 ** 3, freeMemory: 8 * 1024 ** 3 },
        }),
        history: async () => ({
          range: "24h" as const,
          resolution: "minute" as const,
          points: [
            { t: 1000, cpu: 5, cpuMax: 15, memory: 50_000_000, memoryMax: 60_000_000 },
            { t: 2000, cpu: 10, cpuMax: 25, memory: 55_000_000, memoryMax: 70_000_000 },
          ],
        }),
      },
    });

    try {
      expect(await runStatsCommand(ctx, ["api"])).toBe(0);
      expect(out.lines.join("\n")).toContain("12.5%");
      expect(out.lines.join("\n")).toContain("64.0 MB");

      out.lines.length = 0;
      expect(await runStatsCommand(ctx, ["history", "api", "--range", "24h"])).toBe(0);
      expect(out.lines.join("\n")).toContain("peak 25.0%");
    } finally {
      cleanup();
    }
  });
});
