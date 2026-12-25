import { describe, expect, it } from "vitest";
import { parseDotEnv, runEnvCommand } from "./env.js";
import { testContext } from "./testing.js";

describe("env command", () => {
  it("parses .env files with quotes and comments", () => {
    expect(parseDotEnv('# comment\nPORT=3000\nexport API_KEY="abc=123"\nEMPTY=\n')).toEqual([
      { key: "PORT", value: "3000" },
      { key: "API_KEY", value: "abc=123" },
      { key: "EMPTY", value: "" },
    ]);
  });

  it("preserves untouched secrets when setting a new variable", async () => {
    let saved: unknown;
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
        env: async () => [
          { key: "SECRET_TOKEN", value: null, secret: true },
          { key: "NODE_ENV", value: "production", secret: false },
        ],
        setEnv: async ({ vars }: { id: string; vars: unknown }) => {
          saved = vars;
          return [];
        },
      },
    });

    try {
      expect(await runEnvCommand(ctx, ["list", "api"])).toBe(0);
      expect(out.lines.join("\n")).toContain("••••••••");

      expect(await runEnvCommand(ctx, ["set", "api", "LOG_LEVEL=debug"])).toBe(0);
      expect(saved).toEqual([
        { key: "SECRET_TOKEN", value: null, secret: true },
        { key: "NODE_ENV", value: "production", secret: false },
        { key: "LOG_LEVEL", value: "debug", secret: false },
      ]);
    } finally {
      cleanup();
    }
  });
});
