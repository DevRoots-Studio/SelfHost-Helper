import type { LogChunk, ResourceSample, RuntimeStatus } from "@selfhost/plugin-sdk";

/** `docker inspect --format {{json .State}}` → a runtime status. */
export function parseState(json: string): RuntimeStatus {
  let state: { Status?: string; ExitCode?: number; Health?: { Status?: string } };
  try {
    state = JSON.parse(json) as typeof state;
  } catch {
    return "unknown";
  }
  switch (state.Status) {
    case "running":
      return state.Health?.Status === "unhealthy" ? "degraded" : "running";
    case "created":
    case "restarting":
      return "starting";
    case "removing":
      return "stopping";
    case "paused":
      return "degraded";
    case "exited":
      return state.ExitCode === 0 ? "stopped" : "crashed";
    case "dead":
      return "crashed";
    default:
      return "unknown";
  }
}

const UNITS: Record<string, number> = {
  b: 1,
  kb: 1e3,
  mb: 1e6,
  gb: 1e9,
  tb: 1e12,
  kib: 1024,
  mib: 1024 ** 2,
  gib: 1024 ** 3,
  tib: 1024 ** 4,
};

/** `12.5MiB`, `1.2GB`, `512B` → bytes; undefined when unreadable. */
export function parseSize(text: string): number | undefined {
  const match = /^\s*([\d.]+)\s*([a-z]+)\s*$/i.exec(text);
  const unit = match && UNITS[match[2]!.toLowerCase()];
  return match && unit ? Math.round(Number(match[1]) * unit) : undefined;
}

/**
 * One line of `docker stats --no-stream --format {{json .}}`. Docker gives strings
 * (`"CPUPerc":"1.41%"`, `"MemUsage":"9.5MiB / 15GiB"`, `"PIDs":"7"`); Podman's docker command
 * gives numbers (`"CPU":1.41`, `"MemUsage":9949184` bytes, `"PIDs":7`).
 */
export function parseStats(json: string, ts: number): ResourceSample {
  let row: StatsRow;
  try {
    row = JSON.parse(json.trim().split(/\r?\n/)[0] ?? "") as StatsRow;
  } catch {
    return { ts };
  }
  const cpu = typeof row.CPU === "number" ? row.CPU : Number.parseFloat(String(row.CPUPerc ?? ""));
  const memory =
    typeof row.MemUsage === "number"
      ? Math.round(row.MemUsage)
      : parseSize(String(row.MemUsage ?? "").split("/")[0] ?? "");
  const pids =
    typeof row.PIDs === "number" ? row.PIDs : Number.parseInt(String(row.PIDs ?? ""), 10);
  return {
    ts,
    ...(Number.isFinite(cpu) && { cpuPercent: cpu }),
    ...(memory !== undefined && Number.isFinite(memory) && { memoryBytes: memory }),
    ...(Number.isFinite(pids) && { processCount: pids }),
  };
}

interface StatsRow {
  /** Docker: the container id. */
  ID?: unknown;
  /** Podman: the full container id. */
  ContainerID?: unknown;
  CPUPerc?: unknown;
  CPU?: unknown;
  MemUsage?: unknown;
  PIDs?: unknown;
}

/** The container id of one stats line (Docker `ID`, Podman `ContainerID`). */
export function statsContainerId(json: string): string | undefined {
  try {
    const row = JSON.parse(json) as StatsRow;
    const id = row.ID ?? row.ContainerID;
    return typeof id === "string" ? id : undefined;
  } catch {
    return undefined;
  }
}

/** `2024-11-28T10:00:00.123456789Z text` (docker logs --timestamps). */
export function parseLogLine(line: string, stream: "stdout" | "stderr"): LogChunk | undefined {
  const space = line.indexOf(" ");
  const ts = Date.parse(space > 0 ? line.slice(0, space) : line);
  if (Number.isNaN(ts)) return line ? { ts: Date.now(), stream, text: line } : undefined;
  return { ts, stream, text: line.slice(space + 1) };
}

/** `<service id>\t<state>\t<status>` from `docker ps --format`, e.g. `svc\texited\tExited (1) 2 minutes ago`. */
export function parsePsLine(
  line: string,
): { serviceId: string; status: RuntimeStatus } | undefined {
  const [serviceId, state, status = ""] = line.trim().split("\t");
  if (!serviceId || !state) return undefined;
  const exitCode = Number(/Exited \((-?\d+)\)/.exec(status)?.[1] ?? 0);
  const unhealthy = /\(unhealthy\)/.test(status);
  return {
    serviceId,
    status: parseState(
      JSON.stringify({
        Status: state,
        ExitCode: exitCode,
        ...(unhealthy && { Health: { Status: "unhealthy" } }),
      }),
    ),
  };
}
