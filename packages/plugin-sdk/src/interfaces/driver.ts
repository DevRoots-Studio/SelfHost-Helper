import type { Plan } from "@selfhost/domain";
import type { CapabilityRequirements } from "./capabilities.js";

export type DriverId = "native" | "docker" | "kubernetes";

export type RuntimeStatus =
  "stopped" | "starting" | "running" | "degraded" | "crashed" | "stopping" | "unknown";

export type RestartPolicy = "never" | "on-failure" | "always";

export interface DriverContext {
  workspaceId: string;
  serviceId: string;
  deploymentId: string;
  /** Absolute path of the service's source root on the daemon host. */
  sourceRoot: string;
  /** The service's settings plus what the daemon injects (PORT …). */
  env: Readonly<Record<string, string>>;
  restartPolicy: RestartPolicy;
  /** Folder of the service's log segments (12-observability). */
  logDir: string;
  signal: AbortSignal;
  /** Output of deploy steps (install, build); `stream` defaults to "system". */
  log(line: string, stream?: "stdout" | "stderr" | "system"): void;
}

/** Opaque driver-specific result of `prepare` (installed runtime, built image, …). */
export interface PreparedArtifact {
  driver: DriverId;
  ref: string;
}

/** Opaque handle identifying a running instance (supervisor id, container id, k8s deployment). */
export interface RunHandle {
  driver: DriverId;
  ref: string;
}

export interface LogChunk {
  ts: number;
  stream: "stdout" | "stderr" | "system";
  text: string;
}

export interface ResourceSample {
  ts: number;
  /** % of one core; undefined means unknown (never report 0 for unknown — ADR-0030). */
  cpuPercent?: number;
  memoryBytes?: number;
  processCount?: number;
}

/** Container-only (ADR-0030). Native drivers report `supportsLimits: false`. */
export interface ResourceLimits {
  cpus?: number;
  memoryBytes?: number;
}

export interface ExecSession {
  write(data: string): void;
  resize?(cols: number, rows: number): void;
  output: AsyncIterable<string>;
  close(): Promise<void>;
}

export interface Driver extends CapabilityRequirements {
  id: DriverId;
  supportsLimits: boolean;
  prepare(ctx: DriverContext, plan: Plan): Promise<PreparedArtifact>;
  start(
    ctx: DriverContext,
    artifact: PreparedArtifact,
    limits?: ResourceLimits,
  ): Promise<RunHandle>;
  stop(ctx: DriverContext, handle: RunHandle, opts: { graceMs: number }): Promise<void>;
  status(ctx: DriverContext, handle: RunHandle): Promise<RuntimeStatus>;
  logs(ctx: DriverContext, handle: RunHandle, cursor?: string): AsyncIterable<LogChunk>;
  stats(ctx: DriverContext, handle: RunHandle): AsyncIterable<ResourceSample>;
  exec(
    ctx: DriverContext,
    handle: RunHandle,
    command: readonly string[],
    pty: boolean,
  ): Promise<ExecSession>;
  /** Discover what is actually running (after a daemon restart). */
  reconcile(ctx: Pick<DriverContext, "workspaceId" | "signal">): Promise<RunHandle[]>;
  /** The handle of a service's app: each driver runs at most one instance per service. */
  handle(serviceId: string): RunHandle;
  /** Status of every app this driver knows, by service id, in one call (lists, reconciling). */
  statuses?(
    ctx: Pick<DriverContext, "workspaceId" | "signal">,
  ): Promise<Map<string, RuntimeStatus>>;
  /**
   * App output from `sinceMs` on, for drivers whose output doesn't reach the service's log files
   * by itself (Docker keeps it in the engine). Ends when the app stops or `ctx.signal` aborts.
   */
  followLogs?(ctx: DriverContext, handle: RunHandle, sinceMs: number): AsyncIterable<LogChunk>;
  /**
   * A removed service: delete what the driver keeps for it (a container, built images) and, with
   * `data`, the data it kept (a database's volume, ADR-0053).
   */
  forget?(serviceId: string, opts: { data: boolean }): Promise<void>;
}
