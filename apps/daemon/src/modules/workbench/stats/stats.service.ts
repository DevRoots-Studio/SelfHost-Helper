import os from "node:os";
import { Logger } from "@nestjs/common";
import type { ServiceStats, StatsSample } from "@selfhost/contracts";
import type { ContainerSample } from "@selfhost/driver-docker";
import type { ProcessState } from "@selfhost/supervisor-protocol";
import type { Caller } from "../../../gateway/access.js";
import type { AppContext } from "../app-context.js";
import { processTree, readProcessTable, type ProcessTable } from "./process-table.js";

const HISTORY = 150;
/** Stop sampling an app this long after the last time someone asked for its stats. */
const IDLE_MS = 30_000;

interface Track {
  workspaceId: string;
  /** Where the app runs: native apps are read from the process table, others from their driver. */
  driver: string;
  lastAsked: number;
  history: StatsSample[];
  /** CPU time of each process in the tree at the previous sample. */
  previous: Map<number, number>;
  previousAt: number;
  processes: number;
  /** The latest sample of a container app (status, start, restarts). */
  container?: ContainerSample | undefined;
  /** Whether the latest sample had CPU and memory; unknown is never reported as 0 (ADR-0030). */
  measured: boolean;
}

export interface StatsOptions {
  ctx: AppContext;
  /** Current process states from the supervisor, by service id. */
  processStates(): Promise<Map<string, ProcessState> | undefined>;
  /** One sample of every app container of a workspace, by service id (Docker). */
  containers?: (workspaceId: string) => Promise<Map<string, ContainerSample>>;
  readTable?: () => Promise<ProcessTable>;
  intervalMs?: number;
  now?: () => number;
}

const live = (status: ContainerSample["status"] | undefined) =>
  status === "running" || status === "degraded" || status === "starting";

/**
 * CPU and memory of each app (ADR-0030: accurate metrics everywhere): a native app's process tree
 * from the machine's process table, a Docker app's container from Docker. Samples on an interval,
 * but only while someone is looking at an app.
 */
export class StatsService {
  readonly #log = new Logger("Stats");
  readonly #o: Required<Omit<StatsOptions, "ctx" | "processStates" | "containers">> & StatsOptions;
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
    const service = await this.#o.ctx.service(caller, id);
    let track = this.#tracks.get(id);
    if (track && track.driver !== service.driver) {
      // Moved between native and Docker: the old numbers describe something else.
      this.#tracks.delete(id);
      track = undefined;
    }
    if (!track) {
      track = {
        workspaceId: service.workspaceId,
        driver: service.driver,
        lastAsked: 0,
        history: [],
        previous: new Map(),
        previousAt: 0,
        processes: 0,
        measured: false,
      };
      this.#tracks.set(id, track);
    }
    track.lastAsked = this.#o.now();
    this.#ensureTimer();
    if (track.history.length === 0 && !track.container) await this.sample();

    const host = { cores: os.cpus().length, memory: os.totalmem(), freeMemory: os.freemem() };
    const last = track.history.at(-1);
    if (track.driver !== "native") {
      const c = track.container;
      const running = live(c?.status);
      return {
        running,
        pid: null,
        startedAt: running ? (c?.startedAt ?? null) : null,
        restarts: c?.restarts ?? 0,
        processes: running ? (c?.processCount ?? 0) : 0,
        cpu: running && track.measured && last ? last.cpu : null,
        memory: running && track.measured && last ? last.memory : null,
        history: track.history,
        intervalMs: this.#o.intervalMs,
        host,
      };
    }
    const state = (await this.#o.processStates())?.get(id);
    const running = state?.state === "running" || state?.state === "starting";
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
      host,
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
      const native = [...this.#tracks].filter(([, t]) => t.driver === "native");
      const others = [...this.#tracks].filter(([, t]) => t.driver !== "native");
      await Promise.all([this.#sampleNative(native), this.#sampleContainers(others)]);
    } finally {
      this.#sampling = false;
    }
  }

  async #sampleNative(tracks: [string, Track][]): Promise<void> {
    if (tracks.length === 0) return;
    try {
      const states = await this.#o.processStates();
      const livePid = (id: string) => {
        const state = states?.get(id);
        return state && state.state !== "exited" && state.state !== "crashed" ? state.pid : null;
      };
      // Reading the process table is slow on Windows (PowerShell): skip it when nothing runs.
      const anyLive = tracks.some(([id]) => livePid(id));
      const table: ProcessTable = anyLive ? await this.#o.readTable() : new Map();
      const at = this.#o.now();
      for (const [id, track] of tracks) {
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
        track.measured = true;
        push(track, { t: at, cpu, memory });
      }
    } catch (error) {
      this.#log.warn(`Couldn't read process stats: ${String(error)}`);
    }
  }

  async #sampleContainers(tracks: [string, Track][]): Promise<void> {
    if (tracks.length === 0 || !this.#o.containers) return;
    for (const workspaceId of new Set(tracks.map(([, t]) => t.workspaceId))) {
      const mine = tracks.filter(([, t]) => t.workspaceId === workspaceId);
      try {
        const samples = await this.#o.containers(workspaceId);
        const at = this.#o.now();
        for (const [id, track] of mine) {
          const sample = samples.get(id);
          track.container = sample;
          if (!live(sample?.status)) {
            // A stopped app is truly idle: the chart goes on at zero, like for native apps.
            track.measured = true;
            push(track, { t: at, cpu: 0, memory: 0 });
          } else if (sample?.cpuPercent !== undefined && sample.memoryBytes !== undefined) {
            track.measured = true;
            push(track, {
              t: at,
              cpu: Math.round(sample.cpuPercent * 10) / 10,
              memory: sample.memoryBytes,
            });
          } else {
            track.measured = false;
          }
        }
      } catch (error) {
        // Docker isn't reachable: the numbers are unknown, not zero.
        for (const [, track] of mine) track.measured = false;
        this.#log.warn(`Couldn't read container stats: ${String(error)}`);
      }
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

function push(track: Track, sample: StatsSample) {
  track.history.push(sample);
  if (track.history.length > HISTORY) track.history.splice(0, track.history.length - HISTORY);
}
