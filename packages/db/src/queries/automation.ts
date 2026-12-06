import type { CommitRef, Schedule } from "@selfhost/contracts";
import { and, eq, isNotNull, ne, or } from "drizzle-orm";
import type { Db, Tables } from "../core/store.js";

export interface AutomationRow {
  serviceId: string;
  workspaceId: string;
  /** off | deploy | notify */
  gitMode: string;
  /** null = the folder's current upstream. */
  gitBranch: string | null;
  gitIntervalMinutes: number;
  gitLastCheckedAt: number | null;
  gitError: string | null;
  gitFailures: number;
  gitSeenCommit: string | null;
  gitPending: { count: number; latest: CommitRef } | null;
  schedule: Schedule | null;
  scheduleNextRunAt: number | null;
  scheduleLastRunAt: number | null;
  scheduleLastResult: string | null;
  webhookId: string | null;
  /** Sealed (SecretBox). */
  webhookSecret: string | null;
  webhookLastAt: number | null;
  updatedAt: number;
}

export type AutomationPatch = Partial<Omit<AutomationRow, "serviceId" | "workspaceId">>;

/** A service's settings before anything was turned on. */
export const defaultAutomation = (
  workspaceId: string,
  serviceId: string,
  at: number,
): AutomationRow => ({
  serviceId,
  workspaceId,
  gitMode: "off",
  gitBranch: null,
  gitIntervalMinutes: 5,
  gitLastCheckedAt: null,
  gitError: null,
  gitFailures: 0,
  gitSeenCommit: null,
  gitPending: null,
  schedule: null,
  scheduleNextRunAt: null,
  scheduleLastRunAt: null,
  scheduleLastResult: null,
  webhookId: null,
  webhookSecret: null,
  webhookLastAt: null,
  updatedAt: at,
});

/** Automatic deployments per service (ADR-0034, ADR-0048). */
export function automationQueries(t: Tables) {
  const a = t.serviceAutomation;
  const one = (workspaceId: string, serviceId: string) =>
    and(eq(a.workspaceId, workspaceId), eq(a.serviceId, serviceId));

  return {
    async get(db: Db, workspaceId: string, serviceId: string): Promise<AutomationRow | undefined> {
      const [row] = await db.select().from(a).where(one(workspaceId, serviceId));
      return row;
    },

    /** Services with push-to-deploy or a schedule turned on. */
    async listActive(db: Db, workspaceId: string): Promise<AutomationRow[]> {
      return db
        .select()
        .from(a)
        .where(
          and(eq(a.workspaceId, workspaceId), or(ne(a.gitMode, "off"), isNotNull(a.schedule))),
        );
    },

    /** Insert the row with `patch` applied, or apply `patch` to the one there. */
    async upsert(db: Db, row: AutomationRow, patch: AutomationPatch): Promise<void> {
      await db
        .insert(a)
        .values({ ...row, ...patch })
        .onConflictDoUpdate({
          target: a.serviceId,
          set: { updatedAt: row.updatedAt, ...patch },
        });
    },

    /** The service a webhook delivery is for, by the id in its address. */
    async byWebhook(db: Db, webhookId: string): Promise<AutomationRow | undefined> {
      const [row] = await db.select().from(a).where(eq(a.webhookId, webhookId));
      return row;
    },

    async update(db: Db, workspaceId: string, serviceId: string, patch: AutomationPatch) {
      await db.update(a).set(patch).where(one(workspaceId, serviceId));
    },
  };
}

export type AutomationQueries = ReturnType<typeof automationQueries>;
