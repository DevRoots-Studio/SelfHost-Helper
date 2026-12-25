import { describe, expect, it } from "vitest";
import { runDomainsCommand, runTunnelCommand } from "./exposure.js";
import { testContext } from "./testing.js";

const oneApp = [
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
        kind: "web" as const,
        driver: "native" as const,
        source: { type: "localPath" as const, path: "/web" },
        plan: null,
        restartPolicy: "on-failure" as const,
        autoStart: false,
        limits: { cpus: null, memoryMb: null },
        port: 41000,
        url: "http://127.0.0.1:41000",
        status: "running" as const,
        latestDeployment: null,
      },
    ],
  },
];

describe("tunnel & domains commands", () => {
  it("starts a quick tunnel and manages domains", async () => {
    const { ctx, out, cleanup } = testContext({
      projects: { list: async () => oneApp },
      tunnels: {
        start: async () => ({
          configured: true,
          kind: "quick" as const,
          hostname: null,
          autoStart: false,
          state: "online" as const,
          publicUrl: "https://abc.trycloudflare.com",
          error: null,
          logs: [],
        }),
      },
      domains: {
        add: async ({ hostname }: { id: string; hostname: string }) => ({
          id: "dom-1",
          serviceId: "s1",
          hostname,
          state: "waiting" as const,
          message: "Waiting for certificate",
        }),
        settings: async () => ({
          settings: { httpPort: 80, httpsPort: 443, email: "ops@example.com" },
          caddy: { state: "running" as const, error: null, version: "2.11.9" },
        }),
      },
    });

    try {
      expect(await runTunnelCommand(ctx, ["start", "web", "--quick"])).toBe(0);
      expect(out.lines.join("\n")).toContain("https://abc.trycloudflare.com");

      out.lines.length = 0;
      expect(await runDomainsCommand(ctx, ["add", "web", "app.example.com"])).toBe(0);
      expect(out.lines.join("\n")).toContain("app.example.com");

      out.lines.length = 0;
      expect(await runDomainsCommand(ctx, ["settings"])).toBe(0);
      expect(out.lines.join("\n")).toContain("2.11.9");
    } finally {
      cleanup();
    }
  });
});
