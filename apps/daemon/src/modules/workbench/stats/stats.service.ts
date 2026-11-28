import os from "node:os";
import { Logger } from "@nestjs/common";
import type { ServiceStats, StatsSample } from "@selfhost/contracts";
import type { ProcessState } from "@selfhost/supervisor-protocol";
import type { Caller } from "../../../gateway/access.js";
import type { AppContext } from "../app-context.js";
import { processTree, readProcessTable, type ProcessTable } from "./process-table.js";

const HISTORY = 150;
/** Stop sampling an app this long after the last time someone asked for its stats. */
const IDLE_MS = 30_000;

interface Track {
  lastAsked: number;
  history: StatsSample[];
  /** CPU time of each process in the tree at the previous sample. */
  previous: Map<number, number>;
  previousAt: number;
  processes: number;
}

export interface StatsOptions {
  ctx: AppContext;
  /** Current process states from the supervisor, by service id. */
  processStates(): Promise<Map<string, ProcessState> | undefined>;
  readTable?: () => Promise<ProcessTable>;
  intervalMs?: number;
  now?: () => number;
}

/**
 * CPU and memory of each app's process tree (ADR-0030: accurate metrics everywhere). Samples the
 * machine's process table on an interval, but only while someone is looking at an app.
 */
export class StatsService {
  readonly #log = new Logger("Stats");
  readonly #o: Required<Omit<StatsOptions, "ctx" | "processStates">> & StatsOptions;
  readonly #tracks = new Map<string, Track>();
  #timer: NodeJS.Timeout | undefined;
  #sampling = false;

  constructor(options: StatsOptions) {
    this.#o = {
      readTable: () => readProcessTable(),
      intervalMs: process.platform === "win32" ? 3000 : 2000,
      now: () => Date.now(),
      ...options,
    };
  }

  async get(caller: Caller, id: string): Promise<ServiceStats> {
    await this.#o.ctx.service(caller, id);
    let track = this.#tracks.get(id);
    if (!track) {
      track = { lastAsked: 0, history: [], previous: new Map(), previousAt: 0, processes: 0 };
      this.#tracks.set(id, track);
    }
    track.lastAsked = this.#o.now();
    this.#ensureTimer();
    if (track.history.length === 0) await this.sample();

    const state = (await this.#o.processStates())?.get(id);
    const running = state?.state === "running" || state?.state === "starting";
    const last = track.history.at(-1);
    return {
      running,
      pid: running ? (state?.pid ?? null) : null,
      startedAt: running ? (state?.startedAt ?? null) : null,
      restarts: state?.restarts ?? 0,
      processes: running ? track.processes : 0,
      cpu: running && last ? last.cpu : null,
      memory: running && last ? last.memory : null,
      history: track.history,
      intervalMs: this.#o.intervalMs,
      host: { cores: os.cpus().length, memory: os.totalmem(), freeMemory: os.freemem() },
    };
  }

  /** One sample of every watched app. Public for tests. */
  async sample(): Promise<void> {
    if (this.#sampling) return;
    this.#sampling = true;
    try {
      const now = this.#o.now();
      for (const [id, track] of this.#tracks) {
        if (now - track.lastAsked > IDLE_MS) this.#tracks.delete(id);
      }
      if (this.#tracks.size === 0) return;
      const states = await this.#o.processStates();
      const livePid = (id: string) => {
        const state = states?.get(id);
        return state && state.state !== "exited" && state.state !== "crashed" ? state.pid : null;
      };
      // Reading the process table is slow on Windows (PowerShell): skip it when nothing runs.
      const anyLive = [...this.#tracks.keys()].some((id) => livePid(id));
      const table: ProcessTable = anyLive ? await this.#o.readTable() : new Map();
      const at = this.#o.now();
      for (const [id, track] of this.#tracks) {
        const pid = livePid(id);
        const tree = pid ? processTree(table, pid) : [];
        let memory = 0;
        let cpuDelta = 0;
        const current = new Map<number, number>();
        for (const p of tree) {
          const info = table.get(p)!;
          memory += info.memory;
          current.set(p, info.cpuMs);
          // A process new since the last sample counts from zero only after its first sample.
          const before = track.previous.get(p);
          if (before !== undefined) cpuDelta += Math.max(0, info.cpuMs - before);
        }
        const elapsed = track.previousAt ? at - track.previousAt : 0;
        const cpu = elapsed > 0 ? Math.round((cpuDelta / elapsed) * 1000) / 10 : 0;
        track.previous = current;
        track.previousAt = at;
        track.processes = tree.length;
        track.history.push({ t: at, cpu, memory });
        if (track.history.length > HISTORY) track.history.splice(0, track.history.length - HISTORY);
      }
    } catch (error) {
      this.#log.warn(`Couldn't read process stats: ${String(error)}`);
    } finally {
      this.#sampling = false;
    }
  }

  #ensureTimer() {
    if (this.#timer) return;
    this.#timer = setInterval(() => {
      void this.sample().then(() => {
        if (this.#tracks.size === 0) this.shutdown();
      });
    }, this.#o.intervalMs);
    this.#timer.unref();
  }

  forget(ids: readonly string[]) {
    for (const id of ids) this.#tracks.delete(id);
  }

  shutdown() {
    clearInterval(this.#timer);
    this.#timer = undefined;
  }
}
