import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface ProcessInfo {
  ppid: number;
  /** Resident memory in bytes. */
  memory: number;
  /** CPU time used so far (user + system) in milliseconds. */
  cpuMs: number;
}

export type ProcessTable = Map<number, ProcessInfo>;

/** Every process on the machine with its parent, memory and CPU time, without native modules. */
export async function readProcessTable(platform = process.platform): Promise<ProcessTable> {
  if (platform === "win32") return readWindows();
  if (platform === "linux") return readLinux();
  return readPs();
}

async function readWindows(): Promise<ProcessTable> {
  // KernelModeTime/UserModeTime are in 100 ns units.
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId),$($_.WorkingSetSize),$($_.KernelModeTime + $_.UserModeTime)" }';
  const { stdout } = await run(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 15_000 },
  );
  return parseCsvTable(stdout, (ticks) => ticks / 10_000);
}

/** `pid,ppid,memoryBytes,cpu` lines; `toMs` converts the cpu column. */
export function parseCsvTable(text: string, toMs: (cpu: number) => number): ProcessTable {
  const table: ProcessTable = new Map();
  for (const line of text.split(/\r?\n/)) {
    const [pid, ppid, memory, cpu] = line.trim().split(",").map(Number);
    if (!pid || ppid === undefined || Number.isNaN(ppid)) continue;
    table.set(pid, { ppid, memory: memory || 0, cpuMs: toMs(cpu || 0) });
  }
  return table;
}

async function readLinux(): Promise<ProcessTable> {
  const table: ProcessTable = new Map();
  const tick = 100; // USER_HZ is 100 on every mainstream kernel
  const page = 4096;
  const entries = await readdir("/proc");
  await Promise.all(
    entries
      .filter((e) => /^\d+$/.test(e))
      .map(async (pid) => {
        try {
          const stat = await readFile(`/proc/${pid}/stat`, "utf8");
          const info = parseProcStat(stat, tick, page);
          if (info) table.set(Number(pid), info);
        } catch {
          // exited while reading
        }
      }),
  );
  return table;
}

/** Fields of /proc/<pid>/stat after the `(comm)` part, which may contain spaces. */
export function parseProcStat(stat: string, hz: number, pageSize: number): ProcessInfo | null {
  const rest = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  // rest[0] = state (field 3), so field N is rest[N - 3].
  const ppid = Number(rest[1]);
  const utime = Number(rest[11]);
  const stime = Number(rest[12]);
  const rss = Number(rest[21]);
  if ([ppid, utime, stime, rss].some(Number.isNaN)) return null;
  return { ppid, memory: rss * pageSize, cpuMs: ((utime + stime) / hz) * 1000 };
}

async function readPs(): Promise<ProcessTable> {
  const { stdout } = await run("ps", ["-A", "-o", "pid=,ppid=,rss=,time="], {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 15_000,
  });
  const table: ProcessTable = new Map();
  for (const line of stdout.split("\n")) {
    const [pid, ppid, rss, time] = line.trim().split(/\s+/);
    if (!pid || !ppid || !rss || !time) continue;
    table.set(Number(pid), {
      ppid: Number(ppid),
      memory: Number(rss) * 1024,
      cpuMs: parsePsTime(time),
    });
  }
  return table;
}

/** `[[dd-]hh:]mm:ss[.cc]` → milliseconds. */
export function parsePsTime(time: string): number {
  const [days, clock] = time.includes("-") ? time.split("-") : ["0", time];
  const parts = (clock ?? "").split(":").map(Number).reverse();
  const seconds = (parts[0] ?? 0) + (parts[1] ?? 0) * 60 + (parts[2] ?? 0) * 3600;
  return (Number(days) * 86_400 + seconds) * 1000;
}

/** The process and all of its descendants. */
export function processTree(table: ProcessTable, root: number): number[] {
  const children = new Map<number, number[]>();
  for (const [pid, info] of table) {
    if (pid === info.ppid) continue;
    const list = children.get(info.ppid) ?? [];
    list.push(pid);
    children.set(info.ppid, list);
  }
  const out: number[] = [];
  const stack = table.has(root) ? [root] : [];
  const seen = new Set<number>();
  while (stack.length) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    out.push(pid);
    stack.push(...(children.get(pid) ?? []));
  }
  return out;
}
