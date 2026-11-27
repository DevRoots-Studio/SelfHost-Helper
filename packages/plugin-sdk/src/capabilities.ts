/** Host capabilities discovered by the toolchain module (ADR-0015, 10-toolchain). */
export type CapabilityState = "available" | "degraded" | "missing" | "error";

export type FixAction =
  | { kind: "install-managed"; tool: string }
  | { kind: "sign-in"; provider: string }
  | { kind: "start-service"; service: string }
  | { kind: "configure"; setting: string }
  | { kind: "open-docs"; url: string };

export interface Capability {
  /** e.g. "git", "gh.authenticated", "docker.engine", "runtime.node" */
  id: string;
  state: CapabilityState;
  source?: "system" | "managed";
  path?: string;
  version?: string;
  detail?: string;
  fixes: readonly FixAction[];
  checkedAt: number;
}

/** What a plugin or feature needs from the host. */
export interface CapabilityRequirements {
  requires: readonly string[];
  optional?: readonly string[];
}
