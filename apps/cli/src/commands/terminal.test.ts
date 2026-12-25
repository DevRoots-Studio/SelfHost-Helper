import { describe, expect, it } from "vitest";
import { runExecCommand } from "./terminal.js";
import { testContext } from "./testing.js";

describe("exec / terminal command", () => {
  it("runs a remote command, streams output, and returns its exit code", async () => {
    let feedCount = 0;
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
      terminal: {
        run: async ({ command }: { id: string; command: string }) => ({
          id: "sess-1",
          serviceId: "s1",
          command,
          state: "running" as const,
          exitCode: null,
          startedByUserId: "u1",
          startedAt: 1000,
          finishedAt: null,
        }),
        feed: async () => {
          feedCount++;
          if (feedCount === 1) return { sessions: [], lines: [], cursor: 0 };
          return {
            sessions: [
              {
                id: "sess-1",
                serviceId: "s1",
                command: "node -v",
                state: "exited" as const,
                exitCode: 0,
                startedByUserId: "u1",
                startedAt: 1000,
                finishedAt: 1200,
              },
            ],
            lines: [
              { seq: 1, sessionId: "sess-1", stream: "stdout" as const, text: "v24.0.0", ts: 1100 },
            ],
            cursor: 1,
          };
        },
      },
    });

    try {
      const code = await runExecCommand(ctx, ["api", "--", "node", "-v"]);
      expect(code).toBe(0);
      expect(out.lines).toEqual(["v24.0.0"]);
    } finally {
      cleanup();
    }
  });
});
