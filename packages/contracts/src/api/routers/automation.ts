import { z } from "zod";
import { base } from "../meta.js";
import { CommitRefSchema, DeploymentSchema } from "./projects.js";

const Id = z.string().min(1).max(64);

/**
 * What a new commit on the tracked branch does (ADR-0034): nothing, pull it and deploy, or say
 * that it's there and wait for someone to press Deploy.
 */
export const GitWatchModeSchema = z.enum(["off", "deploy", "notify"]);
export type GitWatchMode = z.infer<typeof GitWatchModeSchema>;

/** Minutes between checks of the remote: 1 at least, a day at most. */
export const GIT_WATCH_MIN_INTERVAL_MINUTES = 1;
export const GIT_WATCH_DEFAULT_INTERVAL_MINUTES = 5;

/** A branch name as Git allows it (a rough check; Git has the last word). */
const BranchName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^(?!-)(?!.*\.\.)(?!.*\/\/)[^\s~^:?*[\\]+(?<![/.])$/, "That isn't a valid branch name");

/** "HH:MM" on a 24-hour clock, in the engine computer's time zone. */
export const ScheduleTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 03:30");

/**
 * When a scheduled redeploy runs (ADR-0048): every day or every week at a time, or a 5-field cron
 * expression for anything else. Times are in the engine computer's time zone.
 */
export const ScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("daily"), time: ScheduleTimeSchema }),
  z.object({
    kind: z.literal("weekly"),
    /** 0 = Sunday … 6 = Saturday. */
    day: z.number().int().min(0).max(6),
    time: ScheduleTimeSchema,
  }),
  z.object({ kind: z.literal("cron"), expression: z.string().trim().min(9).max(200) }),
]);
export type Schedule = z.infer<typeof ScheduleSchema>;

export const GitWatchSchema = z.object({
  mode: GitWatchModeSchema,
  /** The branch it follows; null = the branch the app's folder tracks now (its upstream). */
  branch: z.string().nullable(),
  intervalMinutes: z.number().int(),
  /** What it follows right now, e.g. "origin/main"; null when that can't be worked out. */
  tracking: z.string().nullable(),
  lastCheckedAt: z.number().int().nullable(),
  /** When it looks again (null when off). */
  nextCheckAt: z.number().int().nullable(),
  /** Why the last check or update failed, in plain words; null when it worked. */
  error: z.string().nullable(),
  /** Commits on the remote that the app's folder doesn't have yet (notify mode). */
  pending: z.object({ count: z.number().int(), latest: CommitRefSchema }).nullable(),
  /** A webhook, so a push deploys at once (ADR-0034); null = none. */
  webhook: z
    .object({
      /** Its address on the engine, e.g. "/hooks/k3J…"; the client puts the engine's address first. */
      path: z.string(),
      lastDeliveryAt: z.number().int().nullable(),
    })
    .nullable(),
});
export type GitWatch = z.infer<typeof GitWatchSchema>;

export const ScheduleStateSchema = z.object({
  schedule: ScheduleSchema.nullable(),
  /** The engine computer's time zone, which schedule times are in (e.g. "Europe/Berlin"). */
  timeZone: z.string(),
  nextRunAt: z.number().int().nullable(),
  lastRunAt: z.number().int().nullable(),
  /** What happened the last time it ran, e.g. that it was skipped because the app was stopped. */
  lastResult: z.string().nullable(),
});
export type ScheduleState = z.infer<typeof ScheduleStateSchema>;

/** A service's automatic deployments: push-to-deploy and its schedule. */
export const AutomationSchema = z.object({
  serviceId: z.string(),
  git: GitWatchSchema,
  schedule: ScheduleStateSchema,
});
export type Automation = z.infer<typeof AutomationSchema>;

export const automationContract = {
  get: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/automation" })
    .input(z.object({ id: Id }))
    .output(AutomationSchema),
  /** Turn push-to-deploy on or off for a service, and choose its branch and how often it looks. */
  setGit: base
    .meta({
      access: {
        kind: "permission",
        permissions: ["PROJECT_EDIT", "SERVICE_DEPLOY"],
        scope: "project",
      },
    })
    .route({ method: "PUT", path: "/services/{id}/automation/git" })
    .input(
      z.object({
        id: Id,
        mode: GitWatchModeSchema,
        /** null = follow the folder's current upstream. */
        branch: BranchName.nullable().default(null),
        intervalMinutes: z
          .number()
          .int()
          .min(GIT_WATCH_MIN_INTERVAL_MINUTES)
          .max(24 * 60)
          .default(GIT_WATCH_DEFAULT_INTERVAL_MINUTES),
      }),
    )
    .output(AutomationSchema),
  /** Set (or clear, with null) the schedule that redeploys the service. */
  setSchedule: base
    .meta({
      access: {
        kind: "permission",
        permissions: ["SCHEDULES_MANAGE", "SERVICE_DEPLOY"],
        scope: "project",
      },
    })
    .route({ method: "PUT", path: "/services/{id}/automation/schedule" })
    .input(z.object({ id: Id, schedule: ScheduleSchema.nullable() }))
    .output(AutomationSchema),
  /**
   * Make a webhook for the service (or a new secret for it), or remove it. The secret is only
   * ever returned here, once; the engine keeps it sealed.
   */
  setWebhook: base
    .meta({
      access: {
        kind: "permission",
        permissions: ["PROJECT_EDIT", "SERVICE_DEPLOY"],
        scope: "project",
      },
    })
    .route({ method: "PUT", path: "/services/{id}/automation/webhook" })
    .input(z.object({ id: Id, action: z.enum(["create", "rotate", "remove"]) }))
    .output(z.object({ automation: AutomationSchema, secret: z.string().nullable() })),
  /** Look at the remote now instead of waiting ("Check now"). */
  check: base
    .meta({ access: { kind: "permission", permissions: ["SERVICE_DEPLOY"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/automation/check" })
    .input(z.object({ id: Id }))
    .output(AutomationSchema),
  /**
   * Bring in the commits a notify-only service is waiting on (fast-forward only) and deploy them.
   * Refused, with the reason, when the folder has uncommitted changes or can't fast-forward.
   */
  deployPending: base
    .meta({ access: { kind: "permission", permissions: ["SERVICE_DEPLOY"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/automation/deploy" })
    .input(z.object({ id: Id }))
    .output(DeploymentSchema),
};
