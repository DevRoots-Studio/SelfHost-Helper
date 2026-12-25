import { describe, expect, it } from "vitest";
import { runGitCommand } from "./git.js";
import { testContext } from "./testing.js";

describe("git command", () => {
  it("shows status and commits changes", async () => {
    let commitMsg = "";
    const statusObj = {
      available: true,
      repo: true,
      appPath: "",
      branch: "main",
      head: "abc1234",
      upstream: "origin/main",
      ahead: 1,
      behind: 0,
      files: [
        { path: "src/app.ts", staged: "modified" as const, unstaged: null, conflicted: false },
      ],
      operation: null,
      identity: { name: "Ada", email: "ada@example.com" },
      remotes: [{ name: "origin", url: "https://github.com/org/repo.git" }],
    };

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
      git: {
        status: async () => statusObj,
        commit: async ({ message }: { id: string; message: string }) => {
          commitMsg = message;
          return {
            commit: {
              hash: "deadbeef1234",
              short: "deadbee",
              subject: message,
              author: "Ada",
              email: "ada@example.com",
              at: Date.now(),
              refs: ["HEAD -> main"],
            },
            status: { ...statusObj, files: [] },
          };
        },
      },
    });

    try {
      expect(await runGitCommand(ctx, ["status", "web"])).toBe(0);
      expect(out.lines.join("\n")).toContain("origin/main (ahead 1, behind 0)");
      expect(out.lines.join("\n")).toContain("src/app.ts");

      out.lines.length = 0;
      expect(await runGitCommand(ctx, ["commit", "web", "-m", "feat: add cli"])).toBe(0);
      expect(commitMsg).toBe("feat: add cli");
      expect(out.lines.join("\n")).toContain("deadbee");
    } finally {
      cleanup();
    }
  });
});
