import { Logger } from "@nestjs/common";
import type { HistoryPoint, HistoryRange, ServiceHistory } from "@selfhost/contracts";
import { metricsQueries, type MetricsRow, type Store } from "@selfhost/db";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How long each resolution is kept (ADR-0050). */
export const KEEP = { minute: 7 * DAY, hour: 90 * DAY } as const;
/** Hours re-rolled each time: catches up after the engine was off, idempotently. */
const REROLL_HOURS = 24;

const RANGE: Record<HistoryRange, { span: number; resolution: "minute" | "hour" }> = {
  "1h": { span: HOUR, resolution: "minute" },
  "24h": { span: DAY, resolution: "minute" },
  "7d": { span: 7 * DAY, resolution: "hour" },
  "30d": { span: 30 * DAY, resolution: "hour" },
};

interface Open {
  workspaceId: string;
  at: number;
  cpuSum: number;
  cpuMax: number;
  memorySum: number;
  memoryMax: number;
  samples: number;
}

const floor = (t: number, unit: number) => Math.floor(t / unit) * unit;

/** Rows of one period combined: averages weighted by samples, the highest peaks. */
export function combine(
  rows: readonly MetricsRow[],
  resolution: "minute" | "hour",
  at: number,
): MetricsRow {
  const samples = rows.reduce((n, r) => n + r.samples, 0) || 1;
  return {
    serviceId: rows[0]!.serviceId,
    workspaceId: rows[0]!.workspaceId,
    resolution,
    at,
    cpuAvg: Math.round(rows.reduce((n, r) => n + r.cpuAvg * r.samples, 0) / samples),
    cpuMax: Math.max(...rows.map((r) => r.cpuMax)),
    memoryAvg: Math.round(rows.reduce((n, r) => n + r.memoryAvg * r.samples, 0) / samples),
    memoryMax: Math.max(...rows.map((r) => r.memoryMax)),
    samples: rows.reduce((n, r) => n + r.samples, 0),
  };
}

const toPoint = (r: MetricsRow): HistoryPoint => ({
  t: r.at,
  cpu: r.cpuAvg / 10,
  cpuMax: r.cpuMax / 10,
  memory: r.memoryAvg,
  memoryMax: r.memoryMax,
});

/**
 * Apps' CPU and memory over time (12-observability "Metrics", ADR-0050). Live samples are summed
 * into the current minute, written when it ends; once an hour the last day of minutes is rolled
 * into hour rows, and rows past their retention are dropped.
 */
export class MetricsHistory {
  readonly #log = new Logger("Metrics");
  readonly #q;
  readonly #open = new Map<string, Open>();
  #rolledHour = -1;

  constructor(
    private readonly store: Store,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.#q = metricsQueries(store.t);
  }

  /** One live sample of a running app. CPU in percent of a core, memory in bytes. */
  add(serviceId: string, workspaceId: string, sample: { t: number; cpu: number; memory: number }) {
    const at = floor(sample.t, MINUTE);
    let open = this.#open.get(serviceId);
    if (open && open.at !== at) {
      void this.#write([this.#row(serviceId, open)]);
      open = undefined;
    }
    if (!open) {
      open = { workspaceId, at, cpuSum: 0, cpuMax: 0, memorySum: 0, memoryMax: 0, samples: 0 };
      this.#open.set(serviceId, open);
    }
    const cpu = Math.round(sample.cpu * 10);
    open.cpuSum += cpu;
    open.cpuMax = Math.max(open.cpuMax, cpu);
    open.memorySum += sample.memory;
    open.memoryMax = Math.max(open.memoryMax, sample.memory);
    open.samples++;
  }

  /** Writes minutes that have ended, and once an hour rolls up and sweeps. Never throws. */
  async tick(): Promise<void> {
    const now = this.now();
    const current = floor(now, MINUTE);
    const ended = [...this.#open].filter(([, o]) => o.at < current);
    for (const [id] of ended) this.#open.delete(id);
    await this.#write(ended.map(([id, o]) => this.#row(id, o)));
    const hour = floor(now, HOUR);
    if (hour !== this.#rolledHour) {
      this.#rolledHour = hour;
      await this.rollup(hour).catch((error: unknown) =>
        this.#log.warn(`Couldn't roll up metrics: ${String(error)}`),
      );
    }
  }

  /** Hour rows for the last day of completed hours before `hour`, then retention. Public for tests. */
  async rollup(hour: number): Promise<void> {
    const from = hour - REROLL_HOURS * HOUR;
    const minutes = await this.store.run((db) => this.#q.between(db, "minute", from, hour));
    const groups = new Map<string, MetricsRow[]>();
    for (const r of minutes) {
      const key = `${r.serviceId}@${floor(r.at, HOUR)}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const hours = [...groups.values()].map((rows) =>
      combine(rows, "hour", floor(rows[0]!.at, HOUR)),
    );
    const now = this.now();
    await this.store.tx(async (db) => {
      await this.#q.put(db, hours);
      await this.#q.sweep(db, "minute", now - KEEP.minute);
      await this.#q.sweep(db, "hour", now - KEEP.hour);
    });
  }

  async read(workspaceId: string, serviceId: string, range: HistoryRange): Promise<ServiceHistory> {
    const { span, resolution } = RANGE[range];
    const now = this.now();
    const open = this.#open.get(serviceId);
    const live = open ? [this.#row(serviceId, open)] : [];
    if (resolution === "minute") {
      const rows = await this.store.run((db) =>
        this.#q.list(db, workspaceId, serviceId, "minute", now - span),
      );
      return { range, resolution, points: [...rows, ...live].map(toPoint) };
    }
    // Hours rolled so far, and the hour under way from its minutes.
    const hour = floor(now, HOUR);
    const [hours, minutes] = await this.store.run(async (db) => [
      await this.#q.list(db, workspaceId, serviceId, "hour", now - span),
      await this.#q.list(db, workspaceId, serviceId, "minute", hour),
    ]);
    const done = hours.filter((r) => r.at < hour);
    const current = [...minutes, ...live];
    const points = [...done, ...(current.length ? [combine(current, "hour", hour)] : [])];
    return { range, resolution, points: points.map(toPoint) };
  }

  /** Removed apps: their history goes with them. */
  async forget(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    for (const id of ids) this.#open.delete(id);
    await this.store
      .run((db) => this.#q.forget(db, ids))
      .catch((error: unknown) => this.#log.warn(`Couldn't drop metrics: ${String(error)}`));
  }

  /** Shutdown: write the minutes under way, so a restart loses nothing. */
  async flush(): Promise<void> {
    const all = [...this.#open];
    this.#open.clear();
    await this.#write(all.map(([id, o]) => this.#row(id, o)));
  }

  #row(serviceId: string, o: Open): MetricsRow {
    return {
      serviceId,
      workspaceId: o.workspaceId,
      resolution: "minute",
      at: o.at,
      cpuAvg: Math.round(o.cpuSum / o.samples),
      cpuMax: o.cpuMax,
      memoryAvg: Math.round(o.memorySum / o.samples),
      memoryMax: o.memoryMax,
      samples: o.samples,
    };
  }

  async #write(rows: MetricsRow[]): Promise<void> {
    if (rows.length === 0) return;
    try {
      await this.store.run((db) => this.#q.add(db, rows));
    } catch (error) {
      this.#log.warn(`Couldn't save metrics: ${String(error)}`);
    }
  }
}
