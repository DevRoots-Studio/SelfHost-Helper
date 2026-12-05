import { oc } from "@orpc/contract";
import type { PermissionName } from "../permissions/permissions.js";

/**
 * Who may call a procedure (ADR-0009, 05-api-and-transport).
 * - `public`: pre-auth calls only (handshake, pairing). Keep this list tiny. `guessable` marks one
 *   that takes a short code: callers over the network that keep getting it wrong are slowed down.
 * - `local`: no token, but only over the local pipe/socket, which only the daemon's OS user can open
 *   (ADR-0010). Never reachable remotely.
 * - `authenticated`: any paired device of a workspace member.
 * - `permission`: requires all listed permissions; `scope: "project"` applies per-project overrides.
 *   `allowLocal` also lets unsigned callers on the local pipe through — only for read-only facts
 *   the daemon's OS user could read from its data folder anyway.
 */
export type Access =
  | { kind: "public"; guessable?: boolean }
  | { kind: "local" }
  | { kind: "authenticated" }
  | {
      kind: "permission";
      permissions: readonly PermissionName[];
      scope: "workspace" | "project";
      allowLocal?: boolean;
    };

export interface ProcedureMeta {
  access?: Access;
}

/** Base contract builder. Every procedure MUST call `.meta({ access })` — enforced by contract.test.ts. */
export const base = oc.$meta<ProcedureMeta>({});
