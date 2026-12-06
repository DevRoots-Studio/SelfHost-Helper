import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import { ORPCError } from "@orpc/server";
import {
  DATABASE_ENGINES,
  Permission,
  fillDatabase,
  hasAll,
  type Category,
  type Deployment,
  type DetectionResult,
  type EnvVar,
  type LogLine,
  type Plan,
  type Project,
  type RuntimeStatus,
  type Service,
  type ServiceLimits,
} from "@selfhost/contracts";
import {
  identityQueries,
  projectQueries,
  uuidv7,
  type CategoryRow,
  type DeploymentRow,
  type Db,
  type EnvVarRow,
  type IdentityQueries,
  type ProjectQueries,
  type ProjectRow,
  type ServiceRow,
  type Store,
} from "@selfhost/db";
import { readLogsAfter, tailLogs } from "@selfhost/supervisor-protocol";
import type { Caller } from "../../gateway/access.js";
import { FolderError, checkFolder, detectFolder } from "./detection/detect.js";
import type { EventBus } from "../../core/events/event-bus.js";
import type { DeploymentRunner } from "./runtime/deployment-runner.js";
import { PORT_RANGE, allocatePort, isPortFree } from "./runtime/ports.js";
import type { ServiceRemovals } from "./runtime/service-removals.js";
import type { SecretBox } from "../../core/secrets/secret-box.js";

const notFound = (what: string) => new ORPCError("NOT_FOUND", { message: `${what} not found` });

const toCategory = (row: CategoryRow): Category => ({
  id: row.id,
  name: row.name,
  color: row.color,
  sortOrder: row.sortOrder,
  createdAt: row.createdAt,
});
const MASK = "••••••";

export interface EnvInput {
  key: string;
  value: string | null;
  secret: boolean;
}

/** URL-safe name: "My Blog!" → "my-blog". */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return slug || "app";
}

/** The parts of a plan that are code: changing them needs SERVICE_EDIT_COMMANDS. */
const commandsOf = (plan: Plan) =>
  JSON.stringify([
    plan.install,
    plan.build,
    plan.start ?? null,
    plan.workdir,
    plan.staticOutput ?? null,
  ]);

const kindOf = (plan: Plan): Service["kind"] =>
  plan.image
    ? "database"
    : plan.staticOutput !== undefined
      ? "static"
      : plan.ports.length > 0
        ? "web"
        : "worker";

export const toDeployment = (row: DeploymentRow): Deployment => ({
  id: row.id,
  serviceId: row.serviceId,
  number: row.number,
  trigger: row.trigger as Deployment["trigger"],
  revision: row.sourceRevision,
  state: row.state as Deployment["state"],
  error: row.error,
  createdAt: row.createdAt,
  startedAt: row.startedAt,
  finishedAt: row.finishedAt,
});

/**
 * Projects and their services (02-domain-model): create from a detected folder, deploy, stop,
 * settings and logs. The access gate checked the procedure permission; extra rules live here.
 */
export class ProjectsService {
  readonly #q: ProjectQueries;
  readonly #id: IdentityQueries;

  constructor(
    private readonly store: Store,
    private readonly runner: DeploymentRunner,
    private readonly secrets: SecretBox,
    private readonly removals?: ServiceRemovals,
    private readonly events?: EventBus,
    private readonly now: () => number = Date.now,
    private readonly portRange: { first: number; last: number } = PORT_RANGE,
    /** Where databases' folders go (`<dataDir>/databases`, ADR-0053). */
    private readonly databasesDir?: string,
  ) {
    this.#q = projectQueries(store.t);
    this.#id = identityQueries(store.t);
  }

  #changed(caller: Caller, projectId: string, change: "created" | "updated" | "removed"): void {
    this.events?.emit("project.changed", caller.workspaceId, { projectId, change });
  }

  // ---- sidebar groups ------------------------------------------------------------------------

  async listCategories(caller: Caller): Promise<Category[]> {
    const rows = await this.store.run((db) => this.#q.listCategories(db, caller.workspaceId));
    return rows.map(toCategory);
  }

  async createCategory(
    caller: Caller,
    input: { name: string; color: string | null },
  ): Promise<Category> {
    const row = await this.store.tx(async (db) => {
      const created: CategoryRow = {
        id: uuidv7(),
        workspaceId: caller.workspaceId,
        name: input.name,
        color: input.color,
        sortOrder: await this.#q.nextCategoryOrder(db, caller.workspaceId),
        createdAt: this.now(),
      };
      await this.#q.insertCategory(db, created);
      await this.#audit(db, caller, "category.created", created.id, { name: created.name });
      return created;
    });
    this.events?.emit("category.changed", caller.workspaceId, {
      categoryId: row.id,
      change: "created",
    });
    return toCategory(row);
  }

  async updateCategory(
    caller: Caller,
    input: { id: string; name?: string; color?: string | null; sortOrder?: number },
  ): Promise<Category> {
    const { id, ...patch } = input;
    const row = await this.store.tx(async (db) => {
      const current = await this.#q.getCategory(db, caller.workspaceId, id);
      if (!current) throw notFound("Group");
      await this.#q.updateCategory(db, caller.workspaceId, id, patch);
      await this.#audit(db, caller, "category.updated", id, { changes: Object.keys(patch) });
      return { ...current, ...patch };
    });
    this.events?.emit("category.changed", caller.workspaceId, {
      categoryId: id,
      change: "updated",
    });
    return toCategory(row);
  }

  async deleteCategory(caller: Caller, id: string): Promise<{ id: string }> {
    const ungrouped = await this.store.tx(async (db) => {
      const current = await this.#q.getCategory(db, caller.workspaceId, id);
      if (!current) throw notFound("Group");
      const members = (await this.#q.listProjects(db, caller.workspaceId)).filter(
        (p) => p.categoryId === id,
      );
      await this.#q.deleteCategory(db, caller.workspaceId, id);
      await this.#audit(db, caller, "category.deleted", id, { name: current.name });
      return members;
    });
    this.events?.emit("category.changed", caller.workspaceId, {
      categoryId: id,
      change: "removed",
    });
    for (const p of ungrouped) this.#changed(caller, p.id, "updated");
    return { id };
  }

  // ---- projects ------------------------------------------------------------------------------

  async list(caller: Caller): Promise<Project[]> {
    const { projects, services } = await this.store.run(async (db) => ({
      projects: await this.#q.listProjects(db, caller.workspaceId),
      services: await this.#q.listServices(db, caller.workspaceId),
    }));
    const statuses = await this.#statuses(caller.workspaceId);
    return Promise.all(
      projects.map(async (p) =>
        this.#toProject(
          p,
          await Promise.all(
            services.filter((s) => s.projectId === p.id).map((s) => this.#toService(s, statuses)),
          ),
        ),
      ),
    );
  }

  async get(caller: Caller, id: string): Promise<Project> {
    const project = await this.store.run((db) => this.#q.getProject(db, caller.workspaceId, id));
    if (!project) throw notFound("Project");
    const services = await this.store.run((db) => this.#q.listServices(db, caller.workspaceId, id));
    const statuses = await this.#statuses(caller.workspaceId);
    return this.#toProject(
      project,
      await Promise.all(services.map((s) => this.#toService(s, statuses))),
    );
  }

  async detect(_caller: Caller, folder: string): Promise<DetectionResult> {
    try {
      return await detectFolder(folder);
    } catch (error) {
      if (error instanceof FolderError)
        throw new ORPCError("BAD_REQUEST", { message: error.message });
      throw error;
    }
  }

  async create(
    caller: Caller,
    input: { name: string; path: string; plan: Plan; env: EnvInput[]; deploy: boolean },
  ): Promise<Project> {
    let folder: string;
    let detected: DetectionResult;
    try {
      folder = checkFolder(input.path);
      detected = await detectFolder(folder);
    } catch (error) {
      if (error instanceof FolderError)
        throw new ORPCError("BAD_REQUEST", { message: error.message });
      throw error;
    }
    const custom = !detected.plan || commandsOf(detected.plan) !== commandsOf(input.plan);
    if (custom && !hasAll(caller.permissions, Permission.SERVICE_EDIT_COMMANDS)) {
      throw new ORPCError("FORBIDDEN", {
        message:
          "Changing how an app is installed, built or started needs the “Edit commands” permission",
        data: { reason: "SERVICE_EDIT_COMMANDS" },
      });
    }

    const { project } = await this.#insert(caller, {
      name: input.name,
      folder,
      plan: input.plan,
      env: input.env,
      driver: "native",
      deploy: input.deploy,
      audit: { name: input.name, path: folder, custom },
    });
    return this.get(caller, project.id);
  }

  /**
   * A database from the catalogue (ADR-0053): its own app, run in Docker from a ready-made image,
   * with a generated user and password (secret settings) and its data in a Docker volume.
   */
  async createDatabase(caller: Caller, input: { engine: string; name: string }): Promise<Project> {
    const engine = DATABASE_ENGINES.find((e) => e.id === input.engine);
    if (!engine)
      throw new ORPCError("BAD_REQUEST", { message: "That database isn't in the list." });
    if (!this.databasesDir)
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "Databases aren't set up on this engine.",
      });
    const values = {
      user: "app",
      password: crypto.randomBytes(24).toString("base64url"),
      name: slugify(input.name).replace(/-/g, "_") || "app",
    };
    const folder = path.join(this.databasesDir, uuidv7());
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const plan: Plan = {
      detector: `database:${engine.id}`,
      confidence: 1,
      install: [],
      build: [],
      start: { command: engine.id, args: [] },
      workdir: ".",
      ports: [{ name: "db", protocol: "tcp" }],
      env: [],
      notes: [`${engine.label}, in Docker (${engine.image}). Its data is kept in a Docker volume.`],
      // A database's first start creates its files; give it time.
      startTimeoutSeconds: 180,
      image: {
        name: engine.image,
        port: engine.port,
        dataPath: engine.dataPath,
        ...(engine.args && { args: engine.args }),
      },
    };
    const env: EnvInput[] = Object.entries(engine.env).map(([key, template]) => ({
      key,
      value: fillDatabase(template, values),
      secret: template.includes("${PASSWORD}"),
    }));
    const { project } = await this.#insert(caller, {
      name: input.name,
      folder,
      plan,
      env,
      driver: "docker",
      deploy: true,
      audit: { name: input.name, database: engine.id },
    });
    return this.get(caller, project.id);
  }

  /** Give an app a database's connection URL as a secret setting (e.g. DATABASE_URL). */
  async connectDatabase(
    caller: Caller,
    input: { id: string; databaseId: string },
  ): Promise<EnvVar[]> {
    const [app, database] = await this.store.run(async (db) => [
      await this.#q.getService(db, caller.workspaceId, input.id),
      await this.#q.getService(db, caller.workspaceId, input.databaseId),
    ]);
    if (!app || !database) throw notFound("Service");
    const engine = DATABASE_ENGINES.find((e) => `database:${e.id}` === database.plan?.detector);
    if (!engine || database.port === null) {
      throw new ORPCError("BAD_REQUEST", { message: "That isn't a database." });
    }
    const dbEnv = await this.store.run((db) =>
      this.#q.listEnv(db, caller.workspaceId, database.id),
    );
    const read = (key: string) => {
      const row = dbEnv.find((r) => r.key === key);
      return row ? (row.secret ? this.secrets.decrypt(row.value) : row.value) : "";
    };
    const valueOf = (marker: string) => {
      const key = Object.entries(engine.env).find(([, t]) => t === marker)?.[0];
      return key ? read(key) : "";
    };
    const url = fillDatabase(engine.connection.url, {
      user: valueOf("${USER}"),
      password: valueOf("${PASSWORD}"),
      name: valueOf("${NAME}"),
      host: "127.0.0.1",
      port: database.port,
    });
    const existing = await this.store.run((db) => this.#q.listEnv(db, caller.workspaceId, app.id));
    const rows = [
      ...existing.filter((r) => r.key !== engine.connection.key),
      ...this.#envRows(
        caller,
        app.id,
        [{ key: engine.connection.key, value: url, secret: true }],
        [],
      ),
    ];
    await this.store.tx(async (db) => {
      await this.#q.replaceEnv(db, caller.workspaceId, app.id, rows);
      await this.#audit(db, caller, "service.database_connected", app.projectId, {
        database: database.projectId,
        key: engine.connection.key,
      });
    });
    this.#changed(caller, app.projectId, "updated");
    return this.#toEnv(caller, rows);
  }

  /** Insert an app's project and service (and settings), then deploy it if asked. */
  async #insert(
    caller: Caller,
    input: {
      name: string;
      folder: string;
      plan: Plan;
      env: EnvInput[];
      driver: "native" | "docker";
      deploy: boolean;
      audit: Record<string, unknown>;
    },
  ): Promise<{ project: ProjectRow; service: ServiceRow }> {
    const folder = input.folder;
    const at = this.now();
    const needsPort = input.plan.staticOutput !== undefined || input.plan.ports.length > 0;
    const port = needsPort
      ? await allocatePort(
          await this.store.run((db) => this.#q.allocatedPorts(db)),
          isPortFree,
          this.portRange,
        )
      : null;
    const project: ProjectRow = {
      id: uuidv7(),
      workspaceId: caller.workspaceId,
      name: input.name,
      slug: "",
      description: null,
      color: null,
      icon: null,
      sortOrder: 0,
      categoryId: null,
      createdAt: at,
      updatedAt: at,
    };
    const service: ServiceRow = {
      id: uuidv7(),
      workspaceId: caller.workspaceId,
      projectId: project.id,
      name: "app",
      kind: kindOf(input.plan),
      driver: input.driver,
      source: { type: "localPath", path: folder },
      plan: input.plan,
      restartPolicy: "on-failure",
      autoStart: true,
      limits: null,
      port,
      createdAt: at,
      updatedAt: at,
    };
    await this.store.tx(async (db) => {
      const base = slugify(input.name);
      let slug = base;
      for (let n = 2; await this.#q.slugExists(db, caller.workspaceId, slug); n++)
        slug = `${base}-${n}`;
      project.slug = slug;
      await this.#q.insertProject(db, project);
      await this.#q.insertService(db, service);
      await this.#q.replaceEnv(
        db,
        caller.workspaceId,
        service.id,
        this.#envRows(caller, service.id, input.env, []),
      );
      await this.#audit(db, caller, "project.created", project.id, input.audit);
    });
    this.#changed(caller, project.id, "created");
    if (input.deploy)
      await this.runner.deploy(service, { trigger: "manual", userId: caller.userId });
    return { project, service };
  }

  async update(
    caller: Caller,
    input: {
      id: string;
      name?: string;
      description?: string | null;
      color?: string | null;
      icon?: string | null;
      categoryId?: string | null;
    },
  ): Promise<Project> {
    const project = await this.store.run((db) =>
      this.#q.getProject(db, caller.workspaceId, input.id),
    );
    if (!project) throw notFound("Project");
    const patch = {
      ...(input.name !== undefined && { name: input.name }),
      ...(input.color !== undefined && { color: input.color }),
      ...(input.icon !== undefined && { icon: input.icon }),
      ...(input.categoryId !== undefined && { categoryId: input.categoryId }),
      ...(input.description !== undefined && {
        description: input.description?.trim() ? input.description.trimEnd() : null,
      }),
    };
    await this.store.tx(async (db) => {
      if (
        input.categoryId &&
        !(await this.#q.getCategory(db, caller.workspaceId, input.categoryId))
      )
        throw notFound("Group");
      await this.#q.updateProject(db, caller.workspaceId, project.id, {
        ...patch,
        updatedAt: this.now(),
      });
      // Notes can be long and personal: the log says they changed, not what they say.
      const { description, ...logged } = patch;
      await this.#audit(db, caller, "project.updated", project.id, {
        ...logged,
        ...(description !== undefined && { notes: "changed" }),
      });
    });
    this.#changed(caller, project.id, "updated");
    return this.get(caller, project.id);
  }

  async delete(caller: Caller, id: string, deleteData = false): Promise<{ id: string }> {
    const project = await this.store.run((db) => this.#q.getProject(db, caller.workspaceId, id));
    if (!project) throw notFound("Project");
    const services = await this.store.run((db) => this.#q.listServices(db, caller.workspaceId, id));
    for (const service of services) await this.runner.stop(service).catch(() => {});
    // What the driver kept (a container, images) goes; a database's data only when asked.
    for (const service of services) {
      await this.runner
        .driverOf(service)
        ?.forget?.(service.id, { data: deleteData })
        .catch(() => {});
    }
    await this.removals?.emit(services.map((s) => s.id));
    await this.store.tx(async (db) => {
      await this.#q.deleteProject(db, caller.workspaceId, id);
      await this.#audit(db, caller, "project.deleted", id, { name: project.name });
    });
    for (const service of services) {
      fs.rmSync(this.runner.logDir(service.id), { recursive: true, force: true });
    }
    this.#changed(caller, id, "removed");
    return { id };
  }

  // ---- services ------------------------------------------------------------------------------

  async deploy(caller: Caller, serviceId: string): Promise<Deployment> {
    const service = await this.#service(caller, serviceId);
    const deployment = await this.runner.deploy(service, {
      trigger: "manual",
      userId: caller.userId,
    });
    await this.store.run((db) =>
      this.#audit(db, caller, "service.deployed", service.id, { number: deployment.number }),
    );
    return toDeployment(deployment);
  }

  /**
   * Restart policy and starting with the computer take effect the next time the app starts;
   * limits the next time it is deployed. Switching where the app runs (native or Docker) stops it
   * where it ran, so it never runs twice; deploy again to start it in the new place.
   */
  async updateService(
    caller: Caller,
    input: {
      id: string;
      restartPolicy?: Service["restartPolicy"];
      autoStart?: boolean;
      driver?: "native" | "docker";
      limits?: ServiceLimits;
      plan?: Plan;
      port?: number;
    },
  ): Promise<Service> {
    const service = await this.#service(caller, input.id);
    const plan = input.plan ?? service.plan;
    if (input.plan && commandsOf(input.plan) !== (service.plan && commandsOf(service.plan))) {
      if (!hasAll(caller.permissions, Permission.SERVICE_EDIT_COMMANDS)) {
        throw new ORPCError("FORBIDDEN", {
          message:
            "Changing how an app is installed, built or started needs the “Edit commands” permission",
          data: { reason: "SERVICE_EDIT_COMMANDS" },
        });
      }
    }
    const port = await this.#portFor(service, plan, input.port);
    const driver = input.driver ?? service.driver;
    const switching = driver !== service.driver;
    if (switching) {
      const problem = await this.runner.driverProblem(driver);
      if (problem) throw new ORPCError("BAD_REQUEST", { message: problem });
    }
    const limits =
      input.limits === undefined
        ? service.limits
        : input.limits.cpus === null && input.limits.memoryMb === null
          ? null
          : input.limits;
    // Limits are the container runtime's (ADR-0030): native apps can't have them.
    if (limits && !this.runner.driverOf({ driver })?.supportsLimits) {
      throw new ORPCError("BAD_REQUEST", {
        message: "CPU and memory limits need Docker. Run this app in Docker to set them.",
      });
    }
    const patch = {
      ...(input.restartPolicy !== undefined && { restartPolicy: input.restartPolicy }),
      ...(input.autoStart !== undefined && { autoStart: input.autoStart }),
      ...(switching && { driver }),
      ...(input.limits !== undefined && { limits }),
      ...(input.plan !== undefined && { plan: input.plan, kind: kindOf(input.plan) }),
      ...(port !== service.port && { port }),
    };
    if (switching) await this.runner.stop(service, { driver: service.driver });
    await this.store.tx(async (db) => {
      await this.#q.updateService(db, caller.workspaceId, service.id, {
        ...patch,
        updatedAt: this.now(),
      });
      await this.#audit(db, caller, "service.updated", service.id, patch);
    });
    this.#changed(caller, service.projectId, "updated");
    return this.#toService(
      await this.#service(caller, service.id),
      await this.#statuses(caller.workspaceId),
    );
  }

  /**
   * The port the service should have after an update: the one asked for (checked), a new one when
   * a new plan starts serving and it had none, else the one it has.
   */
  async #portFor(service: ServiceRow, plan: Plan | null, asked: number | undefined) {
    const serves = plan !== null && (plan.staticOutput !== undefined || plan.ports.length > 0);
    if (asked === undefined || asked === service.port) {
      if (serves && service.port === null) {
        return allocatePort(
          await this.store.run((db) => this.#q.allocatedPorts(db)),
          isPortFree,
          this.portRange,
        );
      }
      return service.port;
    }
    if (!serves) {
      throw new ORPCError("BAD_REQUEST", {
        message: "This app doesn't listen on a port, so it has none to change.",
      });
    }
    const taken = await this.store.run((db) => this.#q.allocatedPorts(db));
    if (taken.includes(asked)) {
      throw new ORPCError("BAD_REQUEST", {
        message: `Another app here already uses port ${asked}. Pick a different one.`,
      });
    }
    if (!(await isPortFree(asked))) {
      throw new ORPCError("BAD_REQUEST", {
        message: `Something on this computer is already using port ${asked}. Stop it or pick a different one.`,
      });
    }
    return asked;
  }

  async stop(caller: Caller, serviceId: string): Promise<Service> {
    const service = await this.#service(caller, serviceId);
    await this.runner.stop(service);
    await this.store.run((db) => this.#audit(db, caller, "service.stopped", service.id));
    return this.#toService(service, await this.#statuses(caller.workspaceId));
  }

  async deployments(caller: Caller, serviceId: string, limit: number): Promise<Deployment[]> {
    await this.#service(caller, serviceId);
    const rows = await this.store.run((db) =>
      this.#q.listDeployments(db, caller.workspaceId, serviceId, limit),
    );
    return rows.map(toDeployment);
  }

  async logs(
    caller: Caller,
    serviceId: string,
    cursor: string | undefined,
    limit: number,
  ): Promise<{ lines: LogLine[]; cursor: string }> {
    await this.#service(caller, serviceId);
    const dir = this.runner.logDir(serviceId);
    const page = cursor === undefined ? tailLogs(dir, limit) : readLogsAfter(dir, cursor, limit);
    const mask = await this.#masker(caller, serviceId);
    return {
      cursor: page.cursor,
      lines: page.lines.map((l) => ({
        ts: l.ts,
        stream: l.stream,
        text: mask(l.text),
        ...(l.deploymentId && { deploymentId: l.deploymentId }),
      })),
    };
  }

  /** Secret values never show up in logs (12-observability). */
  async #masker(caller: Caller, serviceId: string): Promise<(text: string) => string> {
    const secrets = (await this.#settings(caller.workspaceId, serviceId))
      .filter((s) => s.secret)
      .map((s) => this.secrets.decrypt(s.value))
      .filter((v) => v.length >= 4);
    return (text) => secrets.reduce((t, s) => t.split(s).join(MASK), text);
  }

  /** One page of a log download (compressed and live segments, in order), secrets masked. */
  async exportLogs(
    caller: Caller,
    input: {
      id: string;
      format: "text" | "ndjson";
      since?: number;
      cursor?: string;
      limit: number;
    },
  ): Promise<{ text: string; cursor: string; done: boolean }> {
    await this.#service(caller, input.id);
    const page = readLogsAfter(
      this.runner.logDir(input.id),
      input.cursor ?? "",
      input.limit,
      input.since,
    );
    const mask = await this.#masker(caller, input.id);
    const text = page.lines
      .map((l) => {
        const clean = mask(l.text);
        if (input.format === "ndjson") {
          return JSON.stringify({
            ts: l.ts,
            stream: l.stream,
            text: clean,
            ...(l.deploymentId && { deploymentId: l.deploymentId }),
          });
        }
        // eslint-disable-next-line no-control-regex
        const plain = clean.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
        return `${new Date(l.ts).toISOString()} [${l.stream}] ${plain}`;
      })
      .map((l) => `${l}\n`)
      .join("");
    return { text, cursor: page.cursor, done: page.lines.length < input.limit };
  }

  async env(caller: Caller, serviceId: string): Promise<EnvVar[]> {
    await this.#service(caller, serviceId);
    return this.#toEnv(caller, await this.#settings(caller.workspaceId, serviceId));
  }

  async setEnv(caller: Caller, serviceId: string, vars: EnvInput[]): Promise<EnvVar[]> {
    const service = await this.#service(caller, serviceId);
    const existing = await this.#settings(caller.workspaceId, service.id);
    const rows = this.#envRows(caller, service.id, vars, existing);
    await this.store.tx(async (db) => {
      await this.#q.replaceEnv(db, caller.workspaceId, service.id, rows);
      await this.#audit(db, caller, "service.settings_changed", service.id, {
        keys: vars.map((v) => v.key),
      });
    });
    return this.#toEnv(caller, rows);
  }

  // ---- helpers -------------------------------------------------------------------------------

  async #service(caller: Caller, id: string): Promise<ServiceRow> {
    const service = await this.store.run((db) => this.#q.getService(db, caller.workspaceId, id));
    if (!service) throw notFound("Service");
    return service;
  }

  #settings(workspaceId: string, serviceId: string): Promise<EnvVarRow[]> {
    return this.store.run((db) => this.#q.listEnv(db, workspaceId, serviceId));
  }

  /** Stored rows for new settings; a secret sent as null keeps its stored value. */
  #envRows(
    caller: Caller,
    serviceId: string,
    vars: EnvInput[],
    existing: EnvVarRow[],
  ): EnvVarRow[] {
    const at = this.now();
    return vars.map((v) => {
      let value: string;
      if (v.value === null) {
        const kept = existing.find((e) => e.key === v.key && e.secret);
        if (!kept || !v.secret) {
          throw new ORPCError("BAD_REQUEST", { message: `Enter a value for ${v.key}` });
        }
        value = kept.value;
      } else {
        value = v.secret ? this.secrets.encrypt(v.value) : v.value;
      }
      return {
        id: uuidv7(),
        workspaceId: caller.workspaceId,
        serviceId,
        key: v.key,
        value,
        secret: v.secret,
        updatedAt: at,
      };
    });
  }

  #toEnv(caller: Caller, rows: EnvVarRow[]): EnvVar[] {
    const canRead = hasAll(caller.permissions, Permission.SECRETS_READ);
    return rows.map((r) => ({
      key: r.key,
      secret: r.secret,
      value: !r.secret ? r.value : canRead ? this.secrets.decrypt(r.value) : null,
    }));
  }

  #statuses(workspaceId: string): Promise<Map<string, RuntimeStatus> | undefined> {
    return this.runner.statuses(workspaceId).catch(() => undefined);
  }

  async #toService(
    row: ServiceRow,
    statuses: Map<string, RuntimeStatus> | undefined,
  ): Promise<Service> {
    const [latest] = await this.store.run((db) =>
      this.#q.listDeployments(db, row.workspaceId, row.id, 1),
    );
    const serves =
      row.plan !== null && (row.plan.staticOutput !== undefined || row.plan.ports.length > 0);
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      kind: row.kind as Service["kind"],
      driver: row.driver as Service["driver"],
      source: row.source,
      plan: row.plan,
      restartPolicy: row.restartPolicy as Service["restartPolicy"],
      autoStart: row.autoStart,
      limits: row.limits ?? { cpus: null, memoryMb: null },
      port: row.port,
      url: serves && row.port !== null ? `http://127.0.0.1:${row.port}` : null,
      status: statuses ? (statuses.get(row.id) ?? "stopped") : "unknown",
      latestDeployment: latest ? toDeployment(latest) : null,
    };
  }

  #toProject(row: ProjectRow, services: Service[]): Project {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      description: row.description,
      color: row.color,
      icon: row.icon,
      categoryId: row.categoryId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      services,
    };
  }

  async #audit(
    db: Db,
    caller: Caller,
    action: string,
    target: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await this.#id.appendAudit(db, {
      id: uuidv7(),
      workspaceId: caller.workspaceId,
      actorUserId: caller.userId,
      actorDeviceId: caller.deviceId,
      action,
      target,
      metadata,
      at: this.now(),
    });
  }
}
