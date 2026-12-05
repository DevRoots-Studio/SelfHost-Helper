import type { Plan } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { planFormOf, planFromForm, type PlanForm } from "./plan-form";

const found: Plan = {
  detector: "node",
  confidence: 0.9,
  runtime: { name: "node", version: "22", source: "managed" },
  packageManager: "pnpm",
  install: [{ command: "pnpm", args: ["install", "--frozen-lockfile"] }],
  build: [],
  start: { command: "pnpm", args: ["start"], cwd: "web" },
  workdir: ".",
  ports: [{ name: "web", protocol: "http", target: 3000 }],
  env: [{ key: "TOKEN", required: true, secret: true }],
  healthCheck: { type: "http", path: "/", port: "web", intervalMs: 10_000, timeoutMs: 2000 },
  notes: ["A Next.js site."],
};

const planOf = (form: PlanForm, base?: Plan) => {
  const result = planFromForm(form, base);
  if ("problem" in result) throw new Error(result.problem.text);
  return result.plan;
};

describe("plan form", () => {
  it("writes up an app nothing recognised: a Minecraft server", () => {
    const plan = planOf({
      ...planFormOf(),
      runtime: "java",
      version: "21",
      install: [{ line: "echo eula=true > eula.txt" }],
      start: "java -Xmx2G -jar server.jar nogui --port ${PORT}",
      listens: "tcp",
      startTimeout: "300",
    });
    expect(plan).toEqual({
      detector: "custom",
      confidence: 1,
      runtime: { name: "java", version: "21", source: "managed", flexible: true },
      // A redirect runs through a shell, as typed.
      install: [{ command: "echo eula=true > eula.txt", args: [], shell: true }],
      build: [],
      start: {
        command: "java",
        args: ["-Xmx2G", "-jar", "server.jar", "nogui", "--port", "${PORT}"],
      },
      workdir: ".",
      ports: [{ name: "main", protocol: "tcp" }],
      env: [],
      notes: [],
      startTimeoutSeconds: 300,
    });
  });

  it("runs commands from this computer when it needs no runtime, and a worker has no port", () => {
    const plan = planOf({ ...planFormOf(), start: "./bot --token x", listens: "none" });
    expect(plan.runtime).toBeUndefined();
    expect(plan.ports).toEqual([]);
    expect(plan.startTimeoutSeconds).toBeUndefined();
  });

  it("gives a found plan back unchanged when nothing was changed", () => {
    expect(planOf(planFormOf(found), found)).toEqual(found);
  });

  it("keeps what the form doesn't show while it still fits, and marks a change as custom", () => {
    const form = planFormOf(found);
    const plan = planOf({ ...form, start: "pnpm run serve" }, found);
    expect(plan).toMatchObject({
      detector: "custom",
      packageManager: "pnpm",
      env: found.env,
      healthCheck: found.healthCheck,
      ports: found.ports,
      notes: found.notes,
      runtime: found.runtime,
    });
    // The step's folder stays with an unchanged line, and moves to an edited one.
    expect(plan.start).toEqual({ command: "pnpm", args: ["run", "serve"], cwd: "web" });
  });

  it("drops what no longer fits: a package manager with another runtime, a health check with other ports", () => {
    const plan = planOf(
      { ...planFormOf(found), runtime: "python", version: "3.12", listens: "tcp" },
      found,
    );
    expect(plan.packageManager).toBeUndefined();
    expect(plan.healthCheck).toBeUndefined();
    expect(plan.runtime).toEqual({ name: "python", version: "3.12", source: "managed" });
    expect(plan.ports).toEqual([{ name: "main", protocol: "tcp" }]);
  });

  it("says what's missing or wrong, naming the field", () => {
    const blank = planFormOf();
    const problem = (form: PlanForm) => {
      const result = planFromForm(form);
      return "problem" in result ? result.problem.field : null;
    };
    expect(problem(blank)).toBe("start");
    expect(problem({ ...blank, start: "x", runtime: "java", version: " " })).toBe("version");
    expect(problem({ ...blank, start: "x", startTimeout: "5" })).toBe("timeout");
    expect(problem({ ...blank, start: "x", startTimeout: "abc" })).toBe("timeout");
    expect(problem({ ...blank, start: "x", workdir: "../elsewhere" })).toBe("workdir");
    expect(problem({ ...blank, runsAs: "static" })).toBe("static");
    // The default time to start isn't stored.
    const plan = planOf({ ...blank, start: "x", startTimeout: "60" });
    expect(plan.startTimeoutSeconds).toBeUndefined();
  });

  it("serves a folder of files without a start command", () => {
    const plan = planOf({ ...planFormOf(), runsAs: "static", staticOutput: "public" });
    expect(plan.start).toBeUndefined();
    expect(plan.staticOutput).toBe("public");
    expect(plan.ports).toEqual([]);
  });
});
