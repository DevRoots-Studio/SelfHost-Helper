import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { Db, Tables } from "../core/store.js";

export type MetricsResolution = "minute" | "hour";

export interface MetricsRow {
  serviceId: string;
  workspaceId: string;
  resolution: MetricsResolution;
  /** Start of the period (epoch ms). */
  at: number;
  /** Tenths of a percent of one core. */
  cpuAvg: number;
  cpuMax: number;
  /** Bytes. */
  memoryAvg: number;
  memoryMax: number;
  samples: number;
}

/** An app's CPU and memory history (ADR-0050). */
export function metricsQueries(t: Tables) {
  const m = t.serviceMetrics;
  return {
    /**
     * Store rollups. A period that already has a row (the engine restarted mid-minute) is merged:
     * averages weighted by their samples, the higher peaks.
     */
    async add(db: Db, rows: readonly MetricsRow[]): Promise<void> {
      if (rows.length === 0) return;
      const total = sql`(${m.samples} + excluded.samples)`;
      const weighted = (col: typeof m.cpuAvg | typeof m.memoryAvg, name: string) =>
        sql`(${col} * ${m.samples} + ${sql.raw(`excluded.${name}`)} * excluded.samples) / ${total}`;
      await db
        .insert(m)
        .values(rows.map((r) => ({ ...r, resolution: r.resolution as string })))
        .onConflictDoUpdate({
          target: [m.serviceId, m.resolution, m.at],
          set: {
            cpuAvg: weighted(m.cpuAvg, "cpu_avg"),
            memoryAvg: weighted(m.memoryAvg, "memory_avg"),
            // CASE, not max()/greatest(): the same in SQLite and Postgres.
            cpuMax: sql`case when ${m.cpuMax} > excluded.cpu_max then ${m.cpuMax} else excluded.cpu_max end`,
            memoryMax: sql`case when ${m.memoryMax} > excluded.memory_max then ${m.memoryMax} else excluded.memory_max end`,
            samples: total,
          },
        });
    },

    /** Store rollups, replacing any row of the same period (re-rolling an hour is idempotent). */
    async put(db: Db, rows: readonly MetricsRow[]): Promise<void> {
      if (rows.length === 0) return;
      await db
        .insert(m)
        .values(rows.map((r) => ({ ...r, resolution: r.resolution as string })))
        .onConflictDoUpdate({
          target: [m.serviceId, m.resolution, m.at],
          set: {
            cpuAvg: sql`excluded.cpu_avg`,
            cpuMax: sql`excluded.cpu_max`,
            memoryAvg: sql`excluded.memory_avg`,
            memoryMax: sql`excluded.memory_max`,
            samples: sql`excluded.samples`,
          },
        });
    },

    /** A service's rows of one resolution from `from` on, oldest first. */
    async list(
      db: Db,
      workspaceId: string,
      serviceId: string,
      resolution: MetricsResolution,
      from: number,
    ): Promise<MetricsRow[]> {
      const rows = await db
        .select()
        .from(m)
        .where(
          and(
            eq(m.workspaceId, workspaceId),
            eq(m.serviceId, serviceId),
            eq(m.resolution, resolution),
            gte(m.at, from),
          ),
        )
        .orderBy(asc(m.at));
      return rows as MetricsRow[];
    },

    /** Every service's rows of one resolution in [from, to), to roll them up. */
    async between(
      db: Db,
      resolution: MetricsResolution,
      from: number,
      to: number,
    ): Promise<MetricsRow[]> {
      const rows = await db
        .select()
        .from(m)
        .where(and(eq(m.resolution, resolution), gte(m.at, from), lt(m.at, to)));
      return rows as MetricsRow[];
    },

    /** Drop rows of one resolution older than `before` (retention). */
    async sweep(db: Db, resolution: MetricsResolution, before: number): Promise<void> {
      await db.delete(m).where(and(eq(m.resolution, resolution), lt(m.at, before)));
    },

    /** Removed services' history (their ids are unique across workspaces). */
    async forget(db: Db, serviceIds: readonly string[]): Promise<void> {
      if (serviceIds.length === 0) return;
      await db.delete(m).where(inArray(m.serviceId, [...serviceIds]));
    },
  };
}

export type MetricsQueries = ReturnType<typeof metricsQueries>;
