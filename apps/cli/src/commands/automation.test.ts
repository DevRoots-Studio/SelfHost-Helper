import { describe, expect, it } from "vitest";
import { runAutomationCommand } from "./automation.js";
import { runBackupsCommand } from "./backups.js";
import { testContext } from "./testing.js";

describe("automation & backups commands", () => {
  it("configures git watch and creates webhooks", async () => {
    const autoState = {
      serviceId: "s1",
      git: {
        mode: "deploy" as const,
        branch: null,
        intervalMinutes: 5,
        tracking: "origin/main",
        lastCheckedAt: null,
        nextCheckAt: null,
        error: null,
        pending: null,
        webhook: { path: "/hooks/abc", lastDeliveryAt: null },
      },
      schedule: {
        schedule: { kind: "daily" as const, time: "03:00" },
        timeZone: "UTC",
        nextRunAt: null,
        lastRunAt: null,
        lastResult: null,
      },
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
      automation: {
        setGit: async () => autoState,
        setWebhook: async () => ({ automation: autoState, secret: "whsec_123" }),
      },
    });

    try {
      expect(await runAutomationCommand(ctx, ["git", "web", "--mode", "deploy"])).toBe(0);
      expect(out.lines.join("\n")).toContain("deploy");

      out.lines.length = 0;
      expect(await runAutomationCommand(ctx, ["webhook", "web", "create"])).toBe(0);
      expect(out.lines.join("\n")).toContain("/hooks/abc");
      expect(out.lines.join("\n")).toContain("whsec_123");
    } finally {
      cleanup();
    }
  });

  it("lists and creates backups", async () => {
    const { ctx, out, cleanup } = testContext({
      backups: {
        get: async () => ({
          settings: { dailyAt: "02:00", keep: 7 },
          hasPassphrase: true,
          timeZone: "UTC",
          nextRunAt: null,
          lastError: null,
          backups: [
            {
              name: "2026-12-25.selfhost-backup",
              size: 4096,
              createdAt: 1000,
              trigger: "manual" as const,
              engineVersion: "1.1.1",
            },
          ],
        }),
        create: async () => ({
          name: "new.selfhost-backup",
          size: 8192,
          createdAt: 2000,
          trigger: "manual" as const,
          engineVersion: "1.1.1",
        }),
      },
    });

    try {
      expect(await runBackupsCommand(ctx, ["list"])).toBe(0);
      expect(out.lines.join("\n")).toContain("2026-12-25.selfhost-backup");

      out.lines.length = 0;
      expect(await runBackupsCommand(ctx, ["create"])).toBe(0);
      expect(out.lines.join("\n")).toContain("new.selfhost-backup");
    } finally {
      cleanup();
    }
  });
});
