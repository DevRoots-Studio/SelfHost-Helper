/**
 * Postgres schema (ADR-0007). MUST stay structurally identical to ./sqlite.ts —
 * enforced by schema-parity.test.ts.
 */
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { CommitRef, Plan, Schedule, ServiceLimits, ServiceSource } from "@selfhost/contracts";

const ts = (name: string) => bigint(name, { mode: "number" });

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  ownerUserId: text("owner_user_id"),
  setupCodeHash: text("setup_code_hash"),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts("created_at").notNull(),
});

export const users = pgTable(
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

export const devices = pgTable(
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

export const refreshTokens = pgTable(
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

export const roles = pgTable(
  "roles",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
    color: text("color"),
    position: integer("position").notNull(),
    permissions: text("permissions").notNull(),
    createdAt: ts("created_at").notNull(),
  },
  (t) => [uniqueIndex("roles_workspace_name_idx").on(t.workspaceId, t.name)],
);

export const memberRoles = pgTable(
  "member_roles",
  {
    workspaceId: text("workspace_id").notNull(),
    userId: text("user_id").notNull(),
    roleId: text("role_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId, t.roleId] })],
);

export const invites = pgTable(
  "invites",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    codeHash: text("code_hash").notNull(),
    roleIds: jsonb("role_ids").$type<string[]>().notNull(),
    createdByUserId: text("created_by_user_id").notNull(),
    createdAt: ts("created_at").notNull(),
    expiresAt: ts("expires_at").notNull(),
    redeemedAt: ts("redeemed_at"),
    redeemedByUserId: text("redeemed_by_user_id"),
    revokedAt: ts("revoked_at"),
  },
  (t) => [uniqueIndex("invites_code_hash_idx").on(t.codeHash)],
);

export const auditEvents = pgTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    actorUserId: text("actor_user_id"),
    actorDeviceId: text("actor_device_id"),
    action: text("action").notNull(),
    target: text("target"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    at: ts("at").notNull(),
  },
  (t) => [index("audit_events_workspace_at_idx").on(t.workspaceId, t.at)],
);

export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    name: text("name").notNull(),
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
export const categories = pgTable(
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

export const services = pgTable(
  "services",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    projectId: text("project_id").notNull(),
    name: text("name").notNull(),
    kind: text("kind").notNull(),
    driver: text("driver").notNull(),
    source: jsonb("source").$type<ServiceSource>().notNull(),
    plan: jsonb("plan").$type<Plan>(),
    restartPolicy: text("restart_policy").notNull(),
    autoStart: boolean("auto_start").notNull(),
    limits: jsonb("limits").$type<ServiceLimits>(),
    port: integer("port"),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [
    index("services_project_idx").on(t.workspaceId, t.projectId),
    uniqueIndex("services_port_idx").on(t.port),
  ],
);

export const deployments = pgTable(
  "deployments",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    serviceId: text("service_id").notNull(),
    number: integer("number").notNull(),
    trigger: text("trigger").notNull(),
    sourceRevision: jsonb("source_revision").$type<CommitRef>(),
    plan: jsonb("plan").$type<Plan>().notNull(),
    state: text("state").notNull(),
    error: text("error"),
    createdByUserId: text("created_by_user_id"),
    createdAt: ts("created_at").notNull(),
    startedAt: ts("started_at"),
    finishedAt: ts("finished_at"),
  },
  (t) => [uniqueIndex("deployments_service_number_idx").on(t.serviceId, t.number)],
);

export const envVars = pgTable(
  "env_vars",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    serviceId: text("service_id").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    secret: boolean("secret").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [uniqueIndex("env_vars_service_key_idx").on(t.serviceId, t.key)],
);

/** Public address for a service through Cloudflare (16-v0-feature-parity "Cloudflare tunnels"). */
export const tunnels = pgTable(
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
    enabled: boolean("enabled").notNull(),
    createdAt: ts("created_at").notNull(),
    updatedAt: ts("updated_at").notNull(),
  },
  (t) => [uniqueIndex("tunnels_service_idx").on(t.serviceId)],
);

/** See ./sqlite.ts. */
export const serviceAutomation = pgTable(
  "service_automation",
  {
    serviceId: text("service_id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    gitMode: text("git_mode").notNull().default("off"),
    gitBranch: text("git_branch"),
    gitIntervalMinutes: integer("git_interval_minutes").notNull().default(5),
    gitLastCheckedAt: ts("git_last_checked_at"),
    gitError: text("git_error"),
    gitFailures: integer("git_failures").notNull().default(0),
    gitSeenCommit: text("git_seen_commit"),
    gitPending: jsonb("git_pending").$type<{ count: number; latest: CommitRef }>(),
    schedule: jsonb("schedule").$type<Schedule>(),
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

/** See ./sqlite.ts. */
export const jobs = pgTable(
  "jobs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    type: text("type").notNull(),
    key: text("key"),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    state: text("state").notNull(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(1),
    progress: jsonb("progress").$type<Record<string, unknown>>(),
    error: text("error"),
    runAfter: ts("run_after").notNull(),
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

/** See ./sqlite.ts. */
export const serviceMetrics = pgTable(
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

/** See ./sqlite.ts. */
export const domains = pgTable(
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
