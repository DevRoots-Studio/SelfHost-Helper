import { describe, expect, it } from "vitest";
import type { AppContext } from "../app-context.js";
import {
  parseCsvTable,
  parseProcStat,
  parsePsTime,
  processTree,
  type ProcessTable,
} from "./process-table.js";
import { StatsService } from "./stats.service.js";

describe("process table", () => {
  it("parses Windows CSV, /proc stat and ps times", () => {
    const t = parseCsvTable(
      "10,1,2048,20000000\r\n11,10,1024,0\r\n\r\n",
      (ticks) => ticks / 10_000,
    );
    expect(t.get(10)).toEqual({ ppid: 1, memory: 2048, cpuMs: 2000 });
    const stat = "42 (my app (x)) S 7 42 42 0 -1 4194560 1 0 0 0 150 50 0 0 20 0 3 0 100 1000 25 0";
    expect(parseProcStat(stat, 100, 4096)).toEqual({ ppid: 7, memory: 25 * 4096, cpuMs: 2000 });
    expect(parsePsTime("01:02.50")).toBe(62_500);
    expect(parsePsTime("1-00:00:01")).toBe(86_401_000);
  });

  it("walks a process tree", () => {
    const table: ProcessTable = new Map([
      [1, { ppid: 0, memory: 1, cpuMs: 0 }],
      [2, { ppid: 1, memory: 1, cpuMs: 0 }],
      [3, { ppid: 2, memory: 1, cpuMs: 0 }],
      [4, { ppid: 9, memory: 1, cpuMs: 0 }],
    ]);
    expect(processTree(table, 1).sort()).toEqual([1, 2, 3]);
    expect(processTree(table, 77)).toEqual([]);
  });
});

describe("StatsService", () => {
  it("sums the tree and turns CPU time into a percentage", async () => {
    let now = 1_000;
    let cpu = 0;
    const stats = new StatsService({
      ctx: {
        service: async () => ({ driver: "native", workspaceId: "ws" }),
      } as unknown as AppContext,
      processStates: async () =>
        new Map([
          [
            "svc",
            { id: "svc", pid: 5, state: "running", restarts: 1, startedAt: 1, exitCode: null },
          ],
        ]),
      readTable: async () =>
        new Map([
          [5, { ppid: 1, memory: 100, cpuMs: cpu }],
          [6, { ppid: 5, memory: 50, cpuMs: cpu }],
        ]),
      now: () => now,
      intervalMs: 60_000,
    });
    const caller = {} as never;
    const first = await stats.get(caller, "svc");
    expect(first).toMatchObject({
      running: true,
      pid: 5,
      processes: 2,
      memory: 150,
      cpu: 0,
      restarts: 1,
    });
    now += 1000;
    cpu += 250; // each of the two processes used 250 ms in one second
    await stats.sample();
    const second = await stats.get(caller, "svc");
    expect(second.cpu).toBe(50);
    expect(second.history).toHaveLength(2);
    stats.shutdown();
  });

  it("doesn't read the process table while no watched app runs", async () => {
    let reads = 0;
    const stats = new StatsService({
      ctx: {
        service: async () => ({ driver: "native", workspaceId: "ws" }),
      } as unknown as AppContext,
      processStates: async () => new Map(),
      readTable: async () => {
        reads++;
        return new Map();
      },
      intervalMs: 60_000,
    });
    const result = await stats.get({} as never, "svc");
    expect(result).toMatchObject({ running: false, cpu: null, memory: null, processes: 0 });
    expect(result.history).toHaveLength(1);
    expect(reads).toBe(0);
    stats.shutdown();
  });

  it("reads Docker apps from their container, never reporting unknown as zero", async () => {
    let now = 1_000;
    let sample: Record<string, unknown> | undefined = {
      status: "running",
      startedAt: 500,
      restarts: 2,
      cpuPercent: 12.34,
      memoryBytes: 4096,
      processCount: 3,
      ts: 0,
    };
    let tableReads = 0;
    const stats = new StatsService({
      ctx: {
        service: async () => ({ driver: "docker", workspaceId: "ws" }),
      } as unknown as AppContext,
      processStates: async () => new Map(),
      readTable: async () => {
        tableReads++;
        return new Map();
      },
      containers: async (ws) => {
        expect(ws).toBe("ws");
        if (!sample) throw new Error("Docker isn't running");
        return new Map([["svc", sample as never]]);
      },
      now: () => now,
      intervalMs: 60_000,
    });
    const caller = {} as never;
    expect(await stats.get(caller, "svc")).toMatchObject({
      running: true,
      pid: null,
      startedAt: 500,
      restarts: 2,
      processes: 3,
      cpu: 12.3,
      memory: 4096,
    });

    now += 1000;
    sample = { status: "running", restarts: 2, ts: 0 }; // stats missing this round
    await stats.sample();
    expect(await stats.get(caller, "svc")).toMatchObject({
      running: true,
      cpu: null,
      memory: null,
    });

    now += 1000;
    sample = undefined; // Docker went away
    await stats.sample();
    const gone = await stats.get(caller, "svc");
    expect(gone.cpu).toBeNull();
    expect(gone.history).toHaveLength(1);
    expect(tableReads).toBe(0);
    stats.shutdown();
  });
});
