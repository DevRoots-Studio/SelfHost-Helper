import { z } from "zod";
import { EnvKeySchema, PlanSchema } from "../../deploy/plan.js";
import { ServiceSourceSchema } from "../../deploy/source.js";
import { base } from "../meta.js";

const Id = z.string().min(1).max(64);

export const RuntimeStatusSchema = z.enum([
  "stopped",
  "starting",
  "running",
  "degraded",
  "crashed",
  "stopping",
  "unknown",
]);
export type RuntimeStatus = z.infer<typeof RuntimeStatusSchema>;

/** Deployment state machine (02-domain-model). */
export const DeploymentStateSchema = z.enum([
  "queued",
  "preparing",
  "building",
  "starting",
  "running",
  "failed",
  "stopping",
  "stopped",
  "crashed",
  "superseded",
]);
export type DeploymentState = z.infer<typeof DeploymentStateSchema>;

/** A commit as shown next to a deployment or a pending update. */
export const CommitRefSchema = z.object({
  /** Full hash. */
  commit: z.string(),
  /** First line of its message. */
  subject: z.string(),
});
export type CommitRef = z.infer<typeof CommitRefSchema>;

/** What started a deployment: a person, the engine starting, a new commit, or a schedule. */
export const DeploymentTriggerSchema = z.enum(["manual", "autostart", "git", "import", "schedule"]);
export type DeploymentTrigger = z.infer<typeof DeploymentTriggerSchema>;

export const DeploymentSchema = z.object({
  id: z.string(),
  serviceId: z.string(),
  number: z.number().int(),
  trigger: DeploymentTriggerSchema,
  /** The commit it deployed, when a new commit started it (trigger "git"). */
  revision: CommitRefSchema.nullable(),
  state: DeploymentStateSchema,
  /** Plain-language reason when it failed. */
  error: z.string().nullable(),
  createdAt: z.number().int(),
  startedAt: z.number().int().nullable(),
  finishedAt: z.number().int().nullable(),
});
export type Deployment = z.infer<typeof DeploymentSchema>;

export const RestartPolicySchema = z.enum(["never", "on-failure", "always"]);

/**
 * CPU and memory caps (ADR-0030): enforced by the container runtime, so only for drivers that
 * support them (Docker, Kubernetes). Null means no cap.
 */
export const ServiceLimitsSchema = z.object({
  /** CPU cores, e.g. 0.5 or 2. */
  cpus: z.number().min(0.1).max(256).nullable(),
  memoryMb: z.number().int().min(16).max(1_048_576).nullable(),
});
export type ServiceLimits = z.infer<typeof ServiceLimitsSchema>;

export const ServiceSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  name: z.string(),
  kind: z.enum(["web", "api", "worker", "static", "database", "other"]),
  driver: z.enum(["native", "docker", "kubernetes"]),
  source: ServiceSourceSchema,
  plan: PlanSchema.nullable(),
  restartPolicy: RestartPolicySchema,
  autoStart: z.boolean(),
  limits: ServiceLimitsSchema,
  /** Host port the app listens on (injected as PORT). */
  port: z.number().int().nullable(),
  /** Where to open it on the daemon host, when it serves HTTP. */
  url: z.string().nullable(),
  status: RuntimeStatusSchema,
  latestDeployment: DeploymentSchema.nullable(),
});
export type Service = z.infer<typeof ServiceSchema>;

export const ProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  /** Accent color key from the client palette; null = default. */
  color: z.string().nullable(),
  /** Icon key from the client icon set; null = picked from the app kind. */
  icon: z.string().nullable(),
  /** Sidebar group it's in (shared by the workspace); null = ungrouped. */
  categoryId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  services: z.array(ServiceSchema),
});
export type Project = z.infer<typeof ProjectSchema>;

/** A sidebar group of apps (02-domain-model "Category"), the same for everyone in the workspace. */
export const CategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Palette key; null = no color. */
  color: z.string().nullable(),
  sortOrder: z.number().int(),
  createdAt: z.number().int(),
});
export type Category = z.infer<typeof CategorySchema>;

/** Result of scanning a folder (09-detection-pipeline). */
export const DetectionResultSchema = z.object({
  /** Suggested project name (folder or package name). */
  suggestedName: z.string(),
  /** Best plan, or null if nothing recognised the folder. */
  plan: PlanSchema.nullable(),
  explanation: z.array(z.string()),
  warnings: z.array(z.string()),
  /** Other detectors that matched, best first. */
  alternatives: z.array(z.object({ detector: z.string(), confidence: z.number() })),
});
export type DetectionResult = z.infer<typeof DetectionResultSchema>;

/** A setting as shown to the user. Secret values are hidden without SECRETS_READ. */
export const EnvVarSchema = z.object({
  key: z.string(),
  /** null = secret whose value the caller may not read. */
  value: z.string().nullable(),
  secret: z.boolean(),
});
export type EnvVar = z.infer<typeof EnvVarSchema>;

const EnvInput = z
  .array(
    z.object({
      key: EnvKeySchema,
      /** For a secret, null keeps the stored value. */
      value: z.string().max(65_536).nullable(),
      secret: z.boolean(),
    }),
  )
  .max(200)
  .refine((vars) => new Set(vars.map((v) => v.key)).size === vars.length, "Duplicate setting");

export const LogLineSchema = z.object({
  ts: z.number().int(),
  stream: z.enum(["stdout", "stderr", "system"]),
  text: z.string(),
  deploymentId: z.string().optional(),
});
export type LogLine = z.infer<typeof LogLineSchema>;

const ProjectName = z.string().trim().min(1).max(80);
const FolderPath = z.string().trim().min(1).max(1000);
/** Palette or icon key, e.g. "indigo" or "rocket". */
const StyleKey = z.string().regex(/^[a-z0-9-]{1,32}$/);

export const projectsContract = {
  list: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/projects" })
    .output(z.array(ProjectSchema)),
  get: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/projects/{id}" })
    .input(z.object({ id: Id }))
    .output(ProjectSchema),
  /** Look at a folder on the daemon host and propose how to run it. Reads only manifests. */
  detect: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_CREATE"], scope: "workspace" } })
    .route({ method: "POST", path: "/projects/detect" })
    .input(z.object({ path: FolderPath }))
    .output(DetectionResultSchema),
  /**
   * Create a project with one service from a folder. Commands that differ from what detection
   * proposes need SERVICE_EDIT_COMMANDS as well (commands are code).
   */
  create: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_CREATE"], scope: "workspace" } })
    .route({ method: "POST", path: "/projects" })
    .input(
      z.object({
        name: ProjectName,
        path: FolderPath,
        plan: PlanSchema,
        env: EnvInput.default([]),
        /** Start a first deployment right away. */
        deploy: z.boolean().default(true),
      }),
    )
    .output(ProjectSchema),
  /** Rename, recolor, change the icon, or move to another sidebar group (null = ungrouped). */
  update: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_EDIT"], scope: "project" } })
    .route({ method: "PATCH", path: "/projects/{id}" })
    .input(
      z.object({
        id: Id,
        name: ProjectName.optional(),
        /** Notes about the app (plain text, shown on its Overview); null or "" clears them. */
        description: z.string().max(10_000).nullable().optional(),
        color: StyleKey.nullable().optional(),
        icon: StyleKey.nullable().optional(),
        categoryId: Id.nullable().optional(),
      }),
    )
    .output(ProjectSchema),
  delete: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_DELETE"], scope: "project" } })
    .route({ method: "DELETE", path: "/projects/{id}" })
    .input(
      z.object({
        id: Id,
        /** Also delete the data the driver kept (a database's Docker volume, ADR-0053). */
        deleteData: z.boolean().default(false),
      }),
    )
    .output(z.object({ id: z.string() })),
  /**
   * Add a database from the catalogue (ADR-0053): its own app, in Docker, with a generated user
   * and password. Needs Docker where the engine runs.
   */
  createDatabase: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_CREATE"], scope: "workspace" } })
    .route({ method: "POST", path: "/databases" })
    .input(
      z.object({
        engine: z.enum(["postgres", "mysql", "mariadb", "redis", "mongodb"]),
        name: ProjectName,
      }),
    )
    .output(ProjectSchema),
  /** Give an app a database's connection URL as a secret setting (e.g. DATABASE_URL). */
  connectDatabase: base
    .meta({ access: { kind: "permission", permissions: ["ENV_EDIT"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/database" })
    .input(z.object({ id: Id, databaseId: Id }))
    .output(z.array(EnvVarSchema)),
};

const CategoryName = z.string().trim().min(1).max(40);

/** Sidebar groups. Everyone who sees apps sees them; changing them takes PROJECT_EDIT. */
export const categoriesContract = {
  list: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/categories" })
    .output(z.array(CategorySchema)),
  create: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_EDIT"], scope: "workspace" } })
    .route({ method: "POST", path: "/categories" })
    .input(z.object({ name: CategoryName, color: StyleKey.nullable() }))
    .output(CategorySchema),
  update: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_EDIT"], scope: "workspace" } })
    .route({ method: "PATCH", path: "/categories/{id}" })
    .input(
      z.object({
        id: Id,
        name: CategoryName.optional(),
        color: StyleKey.nullable().optional(),
        sortOrder: z.number().int().min(0).optional(),
      }),
    )
    .output(CategorySchema),
  /** Its apps become ungrouped. */
  delete: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_EDIT"], scope: "workspace" } })
    .route({ method: "DELETE", path: "/categories/{id}" })
    .input(z.object({ id: Id }))
    .output(z.object({ id: z.string() })),
};

export const servicesContract = {
  /** Build and start the service from its current plan. */
  deploy: base
    .meta({ access: { kind: "permission", permissions: ["SERVICE_DEPLOY"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/deploy" })
    .input(z.object({ id: Id }))
    .output(DeploymentSchema),
  /**
   * Change how the app runs: restart policy, starting with the computer, where it runs (native or
   * Docker), its CPU and memory limits, its plan (how it's installed, built and started) and its
   * port. Switching where it runs stops the app; deploy again. A new plan or port applies on the
   * next start. Changing the commands in the plan needs SERVICE_EDIT_COMMANDS as well.
   */
  update: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_EDIT"], scope: "project" } })
    .route({ method: "PATCH", path: "/services/{id}" })
    .input(
      z.object({
        id: Id,
        restartPolicy: RestartPolicySchema.optional(),
        autoStart: z.boolean().optional(),
        driver: z.enum(["native", "docker"]).optional(),
        limits: ServiceLimitsSchema.optional(),
        plan: PlanSchema.optional(),
        /** The host port the app listens on (its PORT setting). */
        port: z.number().int().min(1024).max(65535).optional(),
      }),
    )
    .output(ServiceSchema),
  stop: base
    .meta({ access: { kind: "permission", permissions: ["SERVICE_CONTROL"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/stop" })
    .input(z.object({ id: Id }))
    .output(ServiceSchema),
  deployments: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/deployments" })
    .input(z.object({ id: Id, limit: z.coerce.number().int().min(1).max(100).default(20) }))
    .output(z.array(DeploymentSchema)),
  /** Recent log lines, or the ones after `cursor` (poll with the returned cursor to follow). */
  logs: base
    .meta({ access: { kind: "permission", permissions: ["LOGS_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/logs" })
    .input(
      z.object({
        id: Id,
        cursor: z.string().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(2000).default(500),
      }),
    )
    .output(z.object({ lines: z.array(LogLineSchema), cursor: z.string() })),
  /**
   * The app's logs as a file's text, a page at a time (call again with the returned cursor until
   * `done`), so a download never has to fit in one response. `since` is a time in ms.
   */
  exportLogs: base
    .meta({ access: { kind: "permission", permissions: ["LOGS_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/logs/export" })
    .input(
      z.object({
        id: Id,
        format: z.enum(["text", "ndjson"]).default("text"),
        since: z.coerce.number().int().min(0).optional(),
        cursor: z.string().max(100).optional(),
        limit: z.coerce.number().int().min(1).max(20_000).default(5000),
      }),
    )
    .output(z.object({ text: z.string(), cursor: z.string(), done: z.boolean() })),
  env: base
    .meta({ access: { kind: "permission", permissions: ["ENV_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/env" })
    .input(z.object({ id: Id }))
    .output(z.array(EnvVarSchema)),
  /** Replace all settings; they apply on the next deployment. */
  setEnv: base
    .meta({ access: { kind: "permission", permissions: ["ENV_EDIT"], scope: "project" } })
    .route({ method: "PUT", path: "/services/{id}/env" })
    .input(z.object({ id: Id, vars: EnvInput }))
    .output(z.array(EnvVarSchema)),
};
