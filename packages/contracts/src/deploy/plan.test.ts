import { describe, expect, it } from "vitest";
import { PlanSchema, type Plan } from "./plan.js";

const plan: Plan = {
  detector: "node",
  confidence: 0.95,
  runtime: { name: "node", version: "24", source: "managed" },
  install: [{ command: "pnpm", args: ["install", "--frozen-lockfile"] }],
  build: [{ command: "pnpm", args: ["run", "build"] }],
  start: { command: "pnpm", args: ["run", "start"] },
  workdir: ".",
  ports: [{ name: "web", target: 3000, protocol: "http" }],
  env: [{ key: "DATABASE_URL", required: true, secret: false }],
  healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
  notes: ["This is a Next.js website."],
};

describe("PlanSchema", () => {
  it("accepts a detector plan unchanged", () => {
    expect(PlanSchema.parse(plan)).toEqual(plan);
  });

  it("keeps paths inside the project", () => {
    for (const bad of ["../other", "/etc", "C:\\Windows", "dist/../../x"]) {
      expect(PlanSchema.safeParse({ ...plan, staticOutput: bad }).success, bad).toBe(false);
    }
    expect(PlanSchema.safeParse({ ...plan, workdir: "apps/web" }).success).toBe(true);
  });

  it("takes a start timeout within reason", () => {
    expect(PlanSchema.safeParse({ ...plan, startTimeoutSeconds: 600 }).success).toBe(true);
    for (const bad of [5, 3600, 1.5]) {
      expect(PlanSchema.safeParse({ ...plan, startTimeoutSeconds: bad }).success, String(bad)).toBe(
        false,
      );
    }
  });

  it("rejects invalid setting names", () => {
    const env = [{ key: "BAD KEY", required: false, secret: false }];
    expect(PlanSchema.safeParse({ ...plan, env }).success).toBe(false);
  });
});
