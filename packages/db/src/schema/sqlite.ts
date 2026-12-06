/**
 * SQLite schema (ADR-0007). MUST stay structurally identical to ./pg.ts —
 * enforced by schema-parity.test.ts.
 *
 * Portable conventions (ADR-0024): UUIDv7 text ids, epoch-ms integer timestamps,
 * JSON as validated text, permission bitfields as decimal text (ADR-0009).
 */
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { CommitRef, Plan, Schedule, ServiceLimits, ServiceSource } from "@selfhost/contracts";

const ts = (name: string) => integer(name, { mode: "number" });

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerUserId: text("owner_user_id"),
  /** Hash of the one-time owner setup code; null once the owner exists (ADR-0008). */
  setupCodeHash: text("setup_code_hash"),
  settings: text("settings", { mode: "json" })
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdAt: ts("created_at").notNull(),
});

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    displayName: text("display_name").notNull(),
    createdAt: ts("created_at").notNull(),
    disabledAt: ts("disabled_at"),
  },
  (t) => [index("users_workspace_idx").on(t.workspaceId)],
);

export const devices = sqliteTable(
  "devices",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    name: text("name").notNull(),
    platform: text("platform").notNull(),
    createdAt: ts("created_at").notNull(),
    lastSeenAt: ts("last_seen_at"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [index("devices_workspace_user_idx").on(t.workspaceId, t.userId)],
);

/** Rotating refresh tokens; a reused (already rotated) token revokes its device (ADR-0008). */
export const refreshTokens = sqliteTable(
  "refresh_tokens",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    deviceId: text("device_id").notNull(),
    tokenHash: text("token_hash").notNull(),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
    rotatedAt: ts("rotated_at"),
  },
  (t) => [
    uniqueIndex("refresh_tokens_hash_idx").on(t.tokenHash),
    index("refresh_tokens_device_idx").on(t.workspaceId, t.deviceId),
  ],
);

export const roles = sqliteTable(
  "roles",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    color: text("color"),
    /** Higher = more senior; members manage only roles below their highest (ADR-0009). */
    position: integer("position").notNull(),
    permissions: text("permissions").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [uniqueIndex("roles_workspace_name_idx").on(t.workspaceId, t.name)],
);

export const memberRoles = sqliteTable(
  "member_roles",
  {
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    roleId: text("role_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId, t.roleId] })],
);

export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    codeHash: text("code_hash").notNull(),
    /** JSON array of role ids granted on redemption. */
    roleIds: text("role_ids", { mode: "json" }).$type<string[]>().notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
    redeemedAt: ts("redeemed_at"),
    redeemedByUserId: text("redeemed_by_user_id"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("invites_code_hash_idx").on(t.codeHash)],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    actorUserId: text("actor_user_id"),
    actorDeviceId: text("actor_device_id"),
    action: text("action").notNull(),
    target: text("target"),
    metadata: text("metadata", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    at: ts("at").notNull(),
  },
  (t) => [index("audit_events_workspace_at_idx").on(t.workspaceId, t.at)],
);

export const projects = sqliteTable(
  "projects",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    /** URL-safe name, unique per workspace. */
    slug: text("slug").notNull(),
    description: text("description"),
    /** Accent color key from the client palette (e.g. "indigo"); null = default. */
    color: text("color"),
    /** Icon key from the client icon set; null = picked from the app kind. */
    icon: text("icon"),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Sidebar group (category) it's in; null = ungrouped. */
    categoryId: text("category_id"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [uniqueIndex("projects_workspace_slug_idx").on(t.workspaceId, t.slug)],
);

/** Sidebar groups of apps (02-domain-model "Category"), shared by everyone in the workspace. */
export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    /** Palette key; null = no color. */
    color: text("color"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [index("categories_workspace_idx").on(t.workspaceId)],
);

export const services = sqliteTable(
  "services",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    projectId: text("project_id").notNull(),
    name: text("name").notNull(),
    /** web | api | worker | static | other */
    kind: text("kind").notNull(),
    /** native | docker | kubernetes (ADR-0012) */
    driver: text("driver").notNull(),
    source: text("source", { mode: "json" }).$type<ServiceSource>().notNull(),
    /** The reviewed plan deployments start from; null until detected. */
    plan: text("plan", { mode: "json" }).$type<Plan>(),
    restartPolicy: text("restart_policy").notNull(),
    autoStart: integer("auto_start", { mode: "boolean" }).notNull(),
    /** CPU and memory caps for container drivers (ADR-0030); null = none. */
    limits: text("limits", { mode: "json" }).$type<ServiceLimits>(),
    /** Host port allocated for the "web" port, stable across deployments. */
    port: integer("port"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [
    index("services_project_idx").on(t.workspaceId, t.projectId),
    uniqueIndex("services_port_idx").on(t.port),
  ],
);

export const deployments = sqliteTable(
  "deployments",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    serviceId: text("service_id").notNull(),
    /** 1, 2, 3 … per service. */
    number: integer("number").notNull(),
    /** manual | autostart | git | import | schedule */
    trigger: text("trigger").notNull(),
    /** The commit it deployed, when a new commit started it (02-domain-model `sourceRevision`). */
    sourceRevision: text("source_revision", { mode: "json" }).$type<CommitRef>(),
    /** Frozen copy of the plan this deployment ran. */
    plan: text("plan", { mode: "json" }).$type<Plan>().notNull(),
    /** queued | preparing | building | starting | running | failed | stopping | stopped | crashed */
    state: text("state").notNull(),
    error: text("error"),
    createdByUserId: text("created_by_user_id"),
    createdAt: ts("created_at").notNull(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [uniqueIndex("deployments_service_number_idx").on(t.serviceId, t.number)],
);

/** Settings per service; secret values are encrypted with the workspace key (02-domain-model). */
export const envVars = sqliteTable(
  "env_vars",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    serviceId: text("service_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    secret: integer("secret", { mode: "boolean" }).notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [uniqueIndex("env_vars_service_key_idx").on(t.serviceId, t.key)],
);

/** Public address for a service through Cloudflare (16-v0-feature-parity "Cloudflare tunnels"). */
export const tunnels = sqliteTable(
  "tunnels",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    serviceId: text("service_id").notNull(),
    /** quick (random trycloudflare.com address) | token (the user's named tunnel) */
    kind: text("kind").notNull(),
    /** Connector token for a named tunnel, encrypted with the workspace key. */
    token: text("token"),
    /** Public hostname of a named tunnel, shown to the user. */
    hostname: text("hostname"),
    /** Start again whenever the daemon starts. */
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [uniqueIndex("tunnels_service_idx").on(t.serviceId)],
);

/**
 * Automatic deployments of a service (ADR-0034, ADR-0048): push-to-deploy from its Git remote and
 * a schedule that redeploys it. One row per service, created when either is first set.
 */
export const serviceAutomation = sqliteTable(
  "service_automation",
  {
    serviceId: text("service_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** off | deploy | notify */
    gitMode: text("git_mode").notNull().default("off"),
    /** The branch it follows; null = the folder's current upstream. */
    gitBranch: text("git_branch"),
    gitIntervalMinutes: integer("git_interval_minutes").notNull().default(5),
    gitLastCheckedAt: ts("git_last_checked_at"),
    gitError: text("git_error"),
    /** Failed checks in a row, for the backoff. */
    gitFailures: integer("git_failures").notNull().default(0),
    /** The remote commit last acted on (pulled, or announced), so it's handled once. */
    gitSeenCommit: text("git_seen_commit"),
    /** Commits waiting for approval (notify mode). */
    gitPending: text("git_pending", { mode: "json" }).$type<{ count: number; latest: CommitRef }>(),
    schedule: text("schedule", { mode: "json" }).$type<Schedule>(),
    scheduleNextRunAt: ts("schedule_next_run_at"),
    scheduleLastRunAt: ts("schedule_last_run_at"),
    scheduleLastResult: text("schedule_last_result"),
    /** The webhook's id in its address (/hooks/<id>); null = no webhook. */
    webhookId: text("webhook_id"),
    /** Its secret, sealed with the engine's secret key. */
    webhookSecret: text("webhook_secret"),
    webhookLastAt: ts("webhook_last_at"),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [
    index("service_automation_workspace_idx").on(t.workspaceId),
    uniqueIndex("service_automation_webhook_idx").on(t.webhookId),
  ],
);

/**
 * Durable background work (ADR-0023): deployments, downloads, backups, scheduled tasks. A worker
 * leases a queued job; jobs interrupted by a restart are re-queued or failed on startup.
 */
export const jobs = sqliteTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** Handler name, e.g. `deployment.run`. */
    type: text("type").notNull(),
    /** At most one job per key runs at a time (e.g. a service id). */
    key: text("key"),
    payload: text("payload", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** queued | running | succeeded | failed | cancelled */
    state: text("state").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(1),
    progress: text("progress", { mode: "json" }).$type<Record<string, unknown>>(),
    error: text("error"),
    runAfter: ts("run_after").notNull(),
    /** While running: the worker holds the job until then and renews it. */
    leaseUntil: ts("lease_until"),
    createdAt: ts("created_at").notNull(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [
    index("jobs_state_run_after_idx").on(t.state, t.runAfter),
    index("jobs_key_idx").on(t.key),
  ],
);

/**
 * An app's CPU and memory over time (12-observability "Metrics", ADR-0050): rollups of the live
 * samples, one row per service, resolution and period. "minute" rows are kept 7 days, "hour" rows
 * 90. CPU is in tenths of a percent of one core; memory in bytes.
 */
export const serviceMetrics = sqliteTable(
  "service_metrics",
  {
    serviceId: text("service_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    /** minute | hour */
    resolution: text("resolution").notNull(),
    /** Start of the period (epoch ms). */
    at: ts("at").notNull(),
    cpuAvg: integer("cpu_avg").notNull(),
    cpuMax: integer("cpu_max").notNull(),
    memoryAvg: ts("memory_avg").notNull(),
    memoryMax: ts("memory_max").notNull(),
    /** Live samples it was made from (a period while the app was off has none). */
    samples: integer("samples").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.resolution, t.at] }),
    index("service_metrics_sweep_idx").on(t.resolution, t.at),
  ],
);

/**
 * A domain an app answers on, through Caddy with automatic HTTPS (ADR-0025, ADR-0052). One
 * hostname belongs to one app in the whole engine.
 */
export const domains = sqliteTable(
  "domains",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    serviceId: text("service_id").notNull(),
    /** Lower-case, without a port, e.g. "app.example.com". */
    hostname: text("hostname").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("domains_hostname_idx").on(t.hostname),
    index("domains_service_idx").on(t.serviceId),
  ],
);
