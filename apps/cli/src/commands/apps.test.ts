import type { Project } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { parseCommandToStep, runAppsCommand, runDeployCommand, runGroupsCommand } from "./apps.js";
import { testContext } from "./testing.js";

const sampleProject: Project = {
  id: "prj-1",
  name: "Web App",
  slug: "web-app",
  description: "Main site",
  color: "indigo",
  icon: null,
  categoryId: "cat-1",
  createdAt: 1000,
  updatedAt: 2000,
  services: [
    {
      id: "svc-1",
      projectId: "prj-1",
      name: "app",
      kind: "web",
      driver: "native",
      source: { type: "localPath", path: "/srv/web" },
      plan: {
        detector: "node",
        confidence: 1,
        runtime: { name: "node", version: "24", source: "managed" },
        install: [{ command: "npm", args: ["ci"] }],
        build: [],
        start: { command: "node", args: ["server.js"] },
        workdir: "",
        ports: [{ name: "http", protocol: "http" }],
        env: [],
        notes: [],
      },
      restartPolicy: "on-failure",
      autoStart: true,
      limits: { cpus: null, memoryMb: null },
      port: 41001,
      url: "http://127.0.0.1:41001",
      status: "running",
      latestDeployment: {
        id: "dep-1",
        serviceId: "svc-1",
        number: 3,
        trigger: "manual",
        revision: null,
        state: "running",
        error: null,
        createdAt: 1500,
        startedAt: 1500,
        finishedAt: 2500,
      },
    },
  ],
};

describe("apps, deploy, and groups commands", () => {
  it("parses command strings cleanly into steps", () => {
    expect(parseCommandToStep('node "my server.js" --port 3000')).toEqual({
      command: "node",
      args: ["my server.js", "--port", "3000"],
    });
    expect(parseCommandToStep("npm run build && node dist/index.js")).toEqual({
      command: "npm run build && node dist/index.js",
      args: [],
      shell: true,
    });
  });

  it("lists apps with category names and shows app details", async () => {
    const { ctx, out, cleanup } = testContext({
      projects: {
        list: async () => [sampleProject],
      },
      categories: {
        list: async () => [
          { id: "cat-1", name: "Production", color: "green", sortOrder: 0, createdAt: 1 },
        ],
      },
    });
    try {
      expect(await runAppsCommand(ctx, ["list"])).toBe(0);
      const listing = out.lines.join("\n");
      expect(listing).toContain("Web App");
      expect(listing).toContain("Production");
      expect(listing).toContain("http://127.0.0.1:41001");

      out.lines.length = 0;
      expect(await runAppsCommand(ctx, ["info", "web-app"])).toBe(0);
      expect(out.lines.join("\n")).toContain("node server.js");
    } finally {
      cleanup();
    }
  });

  it("deploys and stops an app", async () => {
    let deployed = "";
    let stopped = "";
    const { ctx, out, cleanup } = testContext({
      projects: {
        list: async () => [sampleProject],
      },
      services: {
        deploy: async ({ id }: { id: string }) => {
          deployed = id;
          return {
            ...sampleProject.services[0]!.latestDeployment!,
            number: 4,
            state: "queued" as const,
          };
        },
        stop: async ({ id }: { id: string }) => {
          stopped = id;
          return { ...sampleProject.services[0]!, status: "stopped" as const };
        },
      },
    });
    try {
      expect(await runDeployCommand(ctx, ["web-app"])).toBe(0);
      expect(deployed).toBe("svc-1");
      expect(out.lines.join("\n")).toContain("#4");

      expect(await runAppsCommand(ctx, ["stop", "web-app"])).toBe(0);
      expect(stopped).toBe("svc-1");
    } finally {
      cleanup();
    }
  });

  it("creates and lists groups", async () => {
    const { ctx, out, cleanup } = testContext({
      categories: {
        create: async ({ name, color }: { name: string; color: string | null }) => ({
          id: "cat-2",
          name,
          color,
          sortOrder: 1,
          createdAt: 1,
        }),
      },
    });
    try {
      expect(await runGroupsCommand(ctx, ["create", "Staging", "--color", "amber"])).toBe(0);
      expect(out.lines.join("\n")).toContain("Staging");
    } finally {
      cleanup();
    }
  });
});
