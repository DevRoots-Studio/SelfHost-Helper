import { describe, expect, it } from "vitest";
import { projectsContract, servicesContract } from "./projects.js";

const inputOf = (procedure: { "~orpc": { inputSchema?: unknown } }) =>
  procedure["~orpc"].inputSchema as {
    safeParse(v: unknown): { success: boolean; data?: unknown };
  };

const plan = {
  detector: "node",
  confidence: 0.9,
  install: [],
  build: [],
  start: { command: "npm", args: ["start"] },
  workdir: ".",
  ports: [],
  env: [],
  notes: [],
};

describe("projects contract", () => {
  it("creates with defaults: deploy right away, no settings", () => {
    const parsed = inputOf(projectsContract.create).safeParse({
      name: " Blog ",
      path: "C:/blog",
      plan,
    });
    expect(parsed).toMatchObject({ success: true, data: { name: "Blog", deploy: true, env: [] } });
  });

  it("rejects duplicate or invalid setting names", () => {
    const setEnv = inputOf(servicesContract.setEnv);
    const v = (key: string) => ({ key, value: "1", secret: false });
    expect(setEnv.safeParse({ id: "s", vars: [v("A"), v("A")] }).success).toBe(false);
    expect(setEnv.safeParse({ id: "s", vars: [v("1BAD")] }).success).toBe(false);
    expect(
      setEnv.safeParse({ id: "s", vars: [v("GOOD"), { key: "TOKEN", value: null, secret: true }] })
        .success,
    ).toBe(true);
  });

  it("reads log paging from query strings", () => {
    expect(inputOf(servicesContract.logs).safeParse({ id: "s", limit: "50" })).toMatchObject({
      success: true,
      data: { id: "s", limit: 50 },
    });
  });
});
