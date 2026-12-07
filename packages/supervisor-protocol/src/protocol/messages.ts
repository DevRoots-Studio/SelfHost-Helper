/**
 * Daemon <-> selfhost-supervisor IPC protocol (ADR-0013).
 *
 * Newline-delimited JSON over a local pipe/socket. The protocol is versioned separately from
 * the API because the supervisor is released rarely and must outlive daemon updates.
 * Bump PROTOCOL_VERSION on any breaking change; the daemon must speak every version that a
 * still-running supervisor may use.
 */
import { z } from "zod";

export const PROTOCOL_VERSION = 1;

export const RestartPolicySchema = z.enum(["never", "on-failure", "always"]);

export const ProcessSpecSchema = z.object({
  /** Stable id chosen by the daemon (service id + deployment number). */
  id: z.string().min(1),
  command: z.string().min(1),
  args: z.array(z.string()),
  cwd: z.string().min(1),
  env: z.record(z.string(), z.string()),
  restartPolicy: RestartPolicySchema,
  /** Directory where the supervisor writes this process's log segments (ADR-0028, 12-observability). */
  logDir: z.string().min(1),
  /** Stamped on every log line so the UI can tell deployments apart. */
  deploymentId: z.string().min(1).optional(),
  pty: z.boolean().default(false),
});
export type ProcessSpec = z.infer<typeof ProcessSpecSchema>;

export const ProcessStateSchema = z.object({
  id: z.string(),
  pid: z.number().int().nullable(),
  /**
   * starting/running/stopping are live; `exited` = finished and not restarting (or stopped);
   * `crashed` = gave up after failures (policy `never`/`on-failure`, or a crash loop).
   */
  state: z.enum(["starting", "running", "exited", "crashed", "stopping"]),
  restarts: z.number().int().min(0),
  startedAt: z.number().int().nullable(),
  exitCode: z.number().int().nullable(),
});
export type ProcessState = z.infer<typeof ProcessStateSchema>;

/** Messages sent by the daemon. Every request carries a correlation id. */
export const DaemonMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), reqId: z.string(), protocolVersion: z.number().int() }),
  z.object({ type: z.literal("start"), reqId: z.string(), spec: ProcessSpecSchema }),
  z.object({
    type: z.literal("stop"),
    reqId: z.string(),
    id: z.string(),
    graceMs: z.number().int().min(0),
  }),
  z.object({ type: z.literal("list"), reqId: z.string() }),
  z.object({ type: z.literal("stdin"), id: z.string(), data: z.string() }),
]);
export type DaemonMessage = z.infer<typeof DaemonMessageSchema>;

/** Messages sent by the supervisor: replies (with reqId) and unsolicited events. */
export const SupervisorMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    reqId: z.string(),
    protocolVersion: z.number().int(),
    supervisorVersion: z.string(),
    /** So the daemon can show (and tests can stop) the exact supervisor process. */
    pid: z.number().int().optional(),
    processes: z.array(ProcessStateSchema),
  }),
  z.object({ type: z.literal("ok"), reqId: z.string() }),
  z.object({
    type: z.literal("error"),
    reqId: z.string(),
    code: z.string(),
    message: z.string(),
  }),
  z.object({ type: z.literal("list"), reqId: z.string(), processes: z.array(ProcessStateSchema) }),
  z.object({ type: z.literal("state"), process: ProcessStateSchema }),
]);
export type SupervisorMessage = z.infer<typeof SupervisorMessageSchema>;

export function encodeMessage(message: DaemonMessage | SupervisorMessage): string {
  return `${JSON.stringify(message)}\n`;
}

export function decodeDaemonMessage(line: string): DaemonMessage {
  return DaemonMessageSchema.parse(JSON.parse(line));
}

export function decodeSupervisorMessage(line: string): SupervisorMessage {
  return SupervisorMessageSchema.parse(JSON.parse(line));
}

/** Default supervisor pipe/socket for a user (pure; callers pass OS facts). */
export function supervisorPipePath(facts: {
  platform: string;
  username: string;
  runtimeDir: string;
  /** Windows: the user's pipe secret, as for the engine's pipe (ADR-0054). */
  secret?: string;
}): string {
  const safeUser = facts.username.replace(/[^A-Za-z0-9_.-]/g, "_");
  if (facts.platform === "win32") {
    const suffix = facts.secret && /^[0-9a-f]{32}$/.test(facts.secret) ? `-${facts.secret}` : "";
    return `\\\\.\\pipe\\selfhost-supervisor-${safeUser}${suffix}`;
  }
  return `${facts.runtimeDir.replace(/\/+$/, "")}/selfhost-supervisor-${safeUser}.sock`;
}
