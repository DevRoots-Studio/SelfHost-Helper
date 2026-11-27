/**
 * Driver-agnostic build/run plan produced by detectors (02-domain-model, 09-detection-pipeline).
 */

/** One command, always as an argument array — never a shell string (06-security). */
export interface Step {
  command: string;
  args: readonly string[];
  /** Relative to the service's source root. */
  cwd?: string;
  /** Set only when the plan genuinely needs a shell and the user approved it. */
  shell?: boolean;
}

export interface PlanRuntime {
  name: string;
  version: string;
  source: "managed" | "system" | "image";
}

export interface PlanPort {
  name: string;
  /** Port inside the container, or the port the app listens on natively. */
  target?: number;
  protocol: "http" | "tcp";
}

export interface PlanEnvVar {
  key: string;
  required: boolean;
  default?: string;
  secret: boolean;
  description?: string;
}

export type HealthCheckSpec =
  | { type: "http"; path: string; port: string; intervalMs: number; timeoutMs: number }
  | { type: "tcp"; port: string; intervalMs: number; timeoutMs: number }
  | { type: "process"; intervalMs: number }
  | { type: "command"; step: Step; intervalMs: number; timeoutMs: number };

export interface Plan {
  /** Detector id that produced the plan, e.g. "node". */
  detector: string;
  /** 0..1 */
  confidence: number;
  runtime?: PlanRuntime;
  packageManager?: string;
  install: readonly Step[];
  build: readonly Step[];
  /** Absent when the service is only static files (`staticOutput`), served without an app process. */
  start?: Step;
  /** Relative to the source root. */
  workdir: string;
  ports: readonly PlanPort[];
  env: readonly PlanEnvVar[];
  healthCheck?: HealthCheckSpec;
  /** Static files to serve (relative to the source root, after the build), e.g. "dist" (ADR-0025). */
  staticOutput?: string;
  /** Plain-language explanation lines shown to the user. */
  notes: readonly string[];
}
