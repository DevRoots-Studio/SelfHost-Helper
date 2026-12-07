import type { V0App } from "@selfhost/client-sdk";
import type { Category, DetectionResult, Plan, PlanRuntime, Project } from "@selfhost/contracts";
import { fromLine, toLine } from "../projects/app-settings/command-line";

/**
 * Bringing SelfHost Helper v0's apps into a V1 workspace (ADR-0017). Each v0 app becomes an app
 * with one service: what detection finds in its folder, run with v0's own start command when it
 * differs, on the runtime version v0 used. Its settings, group, notes and "start with the
 * computer" come along; a named tunnel is set up with v0's token through the broker.
 *
 * Safe to run again: apps already imported (or already in the workspace from the same folder)
 * are skipped, and v0's own data is never changed.
 */

/** What the importer needs from the engine and the broker (a seam for tests). */
export interface ImportApi {
  listProjects(): Promise<Project[]>;
  listCategories(): Promise<Category[]>;
  createCategory(name: string): Promise<Category>;
  detect(path: string): Promise<DetectionResult>;
  createProject(input: {
    name: string;
    path: string;
    plan: Plan;
    env: { key: string; value: string; secret: boolean }[];
    deploy: boolean;
  }): Promise<Project>;
  updateProject(input: {
    id: string;
    description?: string | null;
    categoryId?: string | null;
  }): Promise<unknown>;
  setAutoStart(serviceId: string, autoStart: boolean): Promise<unknown>;
  startQuickTunnel(serviceId: string, autoStart: boolean): Promise<unknown>;
  /** The broker starts a named tunnel with v0's token. */
  startNamedTunnel(uuid: string, serviceId: string): Promise<unknown>;
  recordApp(uuid: string, projectId: string): Promise<unknown>;
  recordGroup(id: string, categoryId: string): Promise<unknown>;
}

export type ImportOutcome =
  | { uuid: string; name: string; status: "imported"; projectId: string; notes: string[] }
  | { uuid: string; name: string; status: "skipped"; projectId: string | null; why: string }
  | { uuid: string; name: string; status: "failed"; why: string };

/** Setting names that hold a secret: kept hidden in V1. */
const SECRET_KEY = /(SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE|API_?KEY|ACCESS_?KEY|CREDENTIALS?|AUTH)/i;
export const looksSecret = (key: string) => SECRET_KEY.test(key);

/** v0's runtime pick as a V1 runtime: "v20.11.0" → node 20.11.0. */
export function runtimeOf(app: V0App): PlanRuntime | undefined {
  const version = (v: string) => v.trim().replace(/^v/i, "");
  if (app.type === "python" && app.pythonVersion) {
    return { name: "python", version: version(app.pythonVersion), source: "managed" };
  }
  if (app.type !== "python" && app.nodeVersion) {
    return { name: "node", version: version(app.nodeVersion), source: "managed" };
  }
  return undefined;
}

/**
 * The plan for a v0 app: detection's, with v0's start command when it's not the same, and v0's
 * runtime version. Without a detected plan, v0's command alone (on the computer's own runtime
 * unless v0 picked a version).
 */
export function planFor(app: V0App, detected: Plan | null): Plan {
  const runtime = runtimeOf(app);
  const start = fromLine(app.script, detected?.start)!;
  const sameStart = !!detected?.start && toLine(detected.start) === toLine(start);
  // v0's default was "npm start"; detection usually knows better then (a build first, a port).
  const keepDetected = !!detected && (sameStart || app.script === "npm start");
  if (detected && keepDetected && !runtime) return detected;
  if (detected && keepDetected && runtime) {
    return detected.runtime?.name === runtime.name ? { ...detected, runtime } : detected;
  }
  const base: Plan = detected ?? {
    detector: "custom",
    confidence: 1,
    install: [],
    build: [],
    workdir: ".",
    // v0 had no ports: it ran the command and kept it running. Waiting for a port a bot or a
    // script never opens would count every start as failed.
    ports: [],
    env: [],
    notes: [],
  };
  return {
    ...base,
    detector: "custom",
    ...(runtime && (!base.runtime || base.runtime.name === runtime.name) && { runtime }),
    start,
    staticOutput: undefined,
    notes: [...base.notes, `Starts with v0's command: ${app.script}`],
  };
}

const samePath = (a: string, b: string) =>
  a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();

/** A name that's free among `taken` (V1 app names are unique in a workspace). */
function freeName(name: string, taken: Set<string>): string {
  const base = name.slice(0, 74);
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; i < 100; i++) {
    const next = `${base} (${i})`;
    if (!taken.has(next.toLowerCase())) return next;
  }
  return `${base} (v0)`;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Import `apps` (v0's, in order) into the workspace. `groups` are v0's groups by id, with the V1
 * group each already became. Reports each app's outcome as it goes.
 */
export async function importV0Apps(opts: {
  apps: V0App[];
  groups: { id: string; name: string; categoryId: string | null }[];
  connectionId: string;
  api: ImportApi;
  /** Start the apps v0 started with the computer. */
  startApps: boolean;
  onProgress?: (outcome: ImportOutcome) => void;
}): Promise<ImportOutcome[]> {
  const { api } = opts;
  const projects = await api.listProjects();
  const taken = new Set(projects.map((p) => p.name.toLowerCase()));
  const existingIds = new Set(projects.map((p) => p.id));
  const categories = await api.listCategories();
  const groupIds = new Map<string, string>();
  for (const g of opts.groups) {
    if (g.categoryId && categories.some((c) => c.id === g.categoryId)) {
      groupIds.set(g.id, g.categoryId);
    }
  }

  /** The V1 group for a v0 group: made once, or one with the same name. */
  const groupFor = async (v0Id: string | null): Promise<string | null> => {
    if (!v0Id) return null;
    const known = groupIds.get(v0Id);
    if (known) return known;
    const group = opts.groups.find((g) => g.id === v0Id);
    if (!group) return null;
    const name = group.name.slice(0, 40);
    const same = categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    const category = same ?? (await api.createCategory(name));
    if (!same) categories.push(category);
    groupIds.set(v0Id, category.id);
    await api.recordGroup(v0Id, category.id);
    return category.id;
  };

  const outcomes: ImportOutcome[] = [];
  const report = (outcome: ImportOutcome) => {
    outcomes.push(outcome);
    opts.onProgress?.(outcome);
  };

  for (const app of opts.apps) {
    const { uuid, name } = app;
    if (
      app.imported &&
      app.imported.connectionId === opts.connectionId &&
      existingIds.has(app.imported.projectId)
    ) {
      report({
        uuid,
        name,
        status: "skipped",
        projectId: app.imported.projectId,
        why: "Already imported",
      });
      continue;
    }
    const sameFolder = projects.find((p) =>
      p.services.some((s) => samePath(s.source.path, app.path)),
    );
    if (sameFolder) {
      await api.recordApp(uuid, sameFolder.id);
      report({
        uuid,
        name,
        status: "skipped",
        projectId: sameFolder.id,
        why: `Already here as ${sameFolder.name}`,
      });
      continue;
    }
    try {
      let detected: DetectionResult;
      try {
        detected = await api.detect(app.path);
      } catch (error) {
        report({
          uuid,
          name,
          status: "failed",
          why: `Couldn't read its folder: ${message(error)}`,
        });
        continue;
      }
      const notes: string[] = [];
      const plan = planFor(app, detected.plan);
      if (plan.detector === "custom" && detected.plan) {
        notes.push(`Runs v0's command (${app.script}) instead of what was found`);
      } else if (!detected.plan) {
        notes.push(
          `Runs v0's command (${app.script}) as a background program, without a web address`,
        );
      }
      const env = app.env.map((v) => ({ key: v.key, value: v.value, secret: looksSecret(v.key) }));
      if (app.rawEnv)
        notes.push("Some settings v0 saved as text weren't brought over: add them in Settings");
      const projectName = freeName(name, taken);
      if (projectName !== name.slice(0, 74)) notes.push(`Named ${projectName}: ${name} was taken`);
      const project = await api.createProject({
        name: projectName,
        path: app.path,
        plan,
        env,
        deploy: opts.startApps && app.autoStart,
      });
      taken.add(projectName.toLowerCase());
      existingIds.add(project.id);
      await api.recordApp(uuid, project.id);

      const categoryId = await groupFor(app.categoryId);
      if (categoryId || app.description) {
        await api.updateProject({
          id: project.id,
          ...(categoryId && { categoryId }),
          ...(app.description && { description: app.description.slice(0, 10_000) }),
        });
      }
      const service = project.services[0];
      if (service && app.autoStart) await api.setAutoStart(service.id, true);
      if (service && app.tunnel.mode === "token" && app.tunnel.hasToken) {
        try {
          await api.startNamedTunnel(uuid, service.id);
          notes.push("Its named tunnel is set up");
        } catch (error) {
          notes.push(`Its named tunnel wasn't set up: ${message(error)}`);
        }
      } else if (service && app.tunnel.mode === "quick" && app.tunnel.autoStart) {
        try {
          await api.startQuickTunnel(service.id, true);
          notes.push("Its quick tunnel starts with the app, at a new address");
        } catch (error) {
          notes.push(`Its quick tunnel wasn't set up: ${message(error)}`);
        }
      }
      if (app.tunnel.tokenUnreadable) {
        notes.push("Its tunnel token couldn't be read on this computer: add it in the Tunnel tab");
      }
      report({ uuid, name, status: "imported", projectId: project.id, notes });
    } catch (error) {
      report({ uuid, name, status: "failed", why: message(error) });
    }
  }
  return outcomes;
}
