import { describe, expect, it } from "vitest";
import { runDatabasesCommand } from "./databases.js";
import { testContext } from "./testing.js";

describe("db command", () => {
  it("lists database engines and connects a database to an app", async () => {
    let connected: { id: string; databaseId: string } | undefined;
    const makeProj = (id: string, name: string, svcId: string) => ({
      id,
      name,
      slug: name.toLowerCase(),
      description: null,
      color: null,
      icon: null,
      categoryId: null,
      createdAt: 1,
      updatedAt: 1,
      services: [
        {
          id: svcId,
          projectId: id,
          name: "svc",
          kind: "web" as const,
          driver: "docker" as const,
          source: { type: "localPath" as const, path: "/tmp" },
          plan: null,
          restartPolicy: "on-failure" as const,
          autoStart: false,
          limits: { cpus: null, memoryMb: null },
          port: 5432,
          url: null,
          status: "running" as const,
          latestDeployment: null,
        },
      ],
    });

    const { ctx, out, cleanup } = testContext({
      projects: {
        list: async () => [
          makeProj("p-app", "api", "svc-app"),
          makeProj("p-db", "main-pg", "svc-pg"),
        ],
        connectDatabase: async (input: { id: string; databaseId: string }) => {
          connected = input;
          return [{ key: "DATABASE_URL", value: null, secret: true }];
        },
      },
    });

    try {
      expect(await runDatabasesCommand(ctx, ["engines"])).toBe(0);
      expect(out.lines.join("\n")).toContain("postgres");

      expect(await runDatabasesCommand(ctx, ["connect", "api", "main-pg"])).toBe(0);
      expect(connected).toEqual({ id: "svc-app", databaseId: "svc-pg" });
    } finally {
      cleanup();
    }
  });
});
