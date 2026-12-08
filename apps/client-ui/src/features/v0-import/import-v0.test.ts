import type { V0App } from "@selfhost/client-sdk";
import type { Category, Plan, Project } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { importV0Apps, looksSecret, planFor, type ImportApi } from "./import-v0";

const v0App = (over: Partial<V0App> = {}): V0App => ({
  uuid: "u1",
  name: "blog",
  path: "/home/me/blog",
  script: "npm start",
  autoStart: false,
  env: [],
  rawEnv: null,
  description: null,
  categoryId: null,
  type: "node",
  nodeVersion: null,
  pythonVersion: null,
  tunnel: { mode: "quick", autoStart: false, hasToken: false, tokenUnreadable: false },
  imported: null,
  ...over,
});

const detected: Plan = {
  detector: "node",
  confidence: 0.9,
  runtime: { name: "node", version: "22", source: "managed", flexible: true },
  install: [{ command: "npm", args: ["install"] }],
  build: [],
  start: { command: "npm", args: ["start"] },
  workdir: ".",
  ports: [{ name: "web", protocol: "http" }],
  env: [],
  notes: [],
};

describe("planFor", () => {
  it("keeps what detection found for v0's default command", () => {
    expect(planFor(v0App(), detected)).toBe(detected);
  });

  it("runs v0's own command when it's different, keeping install steps", () => {
    const plan = planFor(v0App({ script: "node server.js --port 4000" }), detected);
    expect(plan).toMatchObject({
      detector: "custom",
      install: detected.install,
      start: { command: "node", args: ["server.js", "--port", "4000"] },
    });
  });

  it("runs a command with shell features through a shell", () => {
    const plan = planFor(v0App({ script: "npm run build && npm run serve" }), null);
    expect(plan.start).toEqual({
      command: "npm run build && npm run serve",
      args: [],
      shell: true,
    });
    // Nothing found: run it like v0 did, without waiting for a port.
    expect(plan.ports).toEqual([]);
  });

  it("uses the runtime version v0 picked", () => {
    expect(planFor(v0App({ nodeVersion: "v20.11.0" }), detected).runtime).toEqual({
      name: "node",
      version: "20.11.0",
      source: "managed",
    });
    const py = planFor(
      v0App({ type: "python", pythonVersion: "3.12.0", script: "python app.py" }),
      null,
    );
    expect(py.runtime).toEqual({ name: "python", version: "3.12.0", source: "managed" });
  });
});

it("treats keys that name secrets as secret", () => {
  expect(["API_KEY", "DB_PASSWORD", "GITHUB_TOKEN", "stripe_secret"].every(looksSecret)).toBe(true);
  expect(["PORT", "NODE_ENV", "HOST"].some(looksSecret)).toBe(false);
});

/** An engine in memory that records what the importer asked for. */
function fakeApi(existing: Project[] = [], cats: Category[] = []) {
  const calls: string[] = [];
  const projects = [...existing];
  let n = 0;
  const api: ImportApi = {
    listProjects: async () => projects,
    listCategories: async () => cats,
    createCategory: async (name) => {
      calls.push(`group ${name}`);
      return { id: `g${++n}`, name, color: null, sortOrder: 0, createdAt: 0 };
    },
    detect: async (path) => {
      if (path.includes("missing")) throw new Error("ENOENT");
      return {
        suggestedName: "x",
        plan: detected,
        explanation: [],
        warnings: [],
        alternatives: [],
      };
    },
    createProject: async (input) => {
      calls.push(
        `create ${input.name} deploy=${input.deploy} env=${input.env.map((e) => `${e.key}${e.secret ? "*" : ""}`).join(",")}`,
      );
      const project = {
        id: `p${++n}`,
        name: input.name,
        services: [{ id: `s${n}`, source: { type: "localPath", path: input.path } }],
      } as unknown as Project;
      projects.push(project);
      return project;
    },
    updateProject: async (input) => calls.push(`update ${JSON.stringify(input)}`),
    setAutoStart: async (id, on) => calls.push(`autoStart ${id} ${on}`),
    startQuickTunnel: async (id) => calls.push(`quick tunnel ${id}`),
    startNamedTunnel: async (uuid, id) => calls.push(`named tunnel ${uuid} ${id}`),
    recordApp: async (uuid, id) => calls.push(`record ${uuid}=${id}`),
    recordGroup: async (id, cat) => calls.push(`record group ${id}=${cat}`),
  };
  return { api, calls };
}

describe("importV0Apps", () => {
  it("creates each app with its settings, group, notes, start and tunnel", async () => {
    const { api, calls } = fakeApi();
    const outcomes = await importV0Apps({
      connectionId: "c",
      api,
      startApps: true,
      groups: [{ id: "1", name: "Sites", categoryId: null }],
      apps: [
        v0App({
          autoStart: true,
          categoryId: "1",
          description: "my blog",
          env: [
            { key: "PORT", value: "4000" },
            { key: "API_KEY", value: "k" },
          ],
          tunnel: { mode: "token", autoStart: true, hasToken: true, tokenUnreadable: false },
        }),
      ],
    });
    expect(outcomes).toMatchObject([{ status: "imported", projectId: "p1" }]);
    expect(calls).toEqual([
      "create blog deploy=true env=PORT,API_KEY*",
      "record u1=p1",
      "group Sites",
      "record group 1=g2",
      'update {"id":"p1","categoryId":"g2","description":"my blog"}',
      "autoStart s1 true",
      "named tunnel u1 s1",
    ]);
  });

  it("skips apps already imported or already in the workspace from the same folder", async () => {
    const here = {
      id: "p9",
      name: "site",
      services: [{ id: "s9", source: { type: "localPath", path: "/home/me/site/" } }],
    } as unknown as Project;
    const { api, calls } = fakeApi([here]);
    const outcomes = await importV0Apps({
      connectionId: "c",
      api,
      startApps: true,
      groups: [],
      apps: [
        v0App({ uuid: "a", path: "/home/me/site" }),
        v0App({ uuid: "b", imported: { connectionId: "c", projectId: "p9" } }),
      ],
    });
    expect(outcomes.map((o) => o.status)).toEqual(["skipped", "skipped"]);
    expect(calls).toEqual(["record a=p9"]);
  });

  it("imports again an app whose V1 app was deleted, under a free name", async () => {
    const taken = { id: "p5", name: "blog", services: [] } as unknown as Project;
    const { api, calls } = fakeApi([taken]);
    const [outcome] = await importV0Apps({
      connectionId: "c",
      api,
      startApps: false,
      groups: [],
      apps: [v0App({ imported: { connectionId: "c", projectId: "gone" }, autoStart: true })],
    });
    expect(outcome).toMatchObject({ status: "imported" });
    expect(calls[0]).toBe("create blog (2) deploy=false env=");
  });

  it("reports an app whose folder is gone and carries on", async () => {
    const { api } = fakeApi();
    const outcomes = await importV0Apps({
      connectionId: "c",
      api,
      startApps: false,
      groups: [],
      apps: [v0App({ uuid: "x", path: "/missing" }), v0App({ uuid: "y", name: "ok", path: "/ok" })],
    });
    expect(outcomes.map((o) => o.status)).toEqual(["failed", "imported"]);
  });

  it("reuses a group with the same name", async () => {
    const sites: Category = { id: "g7", name: "sites", color: null, sortOrder: 0, createdAt: 0 };
    const { api, calls } = fakeApi([], [sites]);
    await importV0Apps({
      connectionId: "c",
      api,
      startApps: false,
      groups: [{ id: "1", name: "Sites", categoryId: null }],
      apps: [v0App({ categoryId: "1" })],
    });
    expect(calls).not.toContain("group Sites");
    expect(calls).toContain("record group 1=g7");
  });
});
