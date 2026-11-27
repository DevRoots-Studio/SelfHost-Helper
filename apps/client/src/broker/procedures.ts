import { isContractProcedure } from "@orpc/contract";
import type { DaemonClient } from "@selfhost/client-sdk";
import { contract } from "@selfhost/contracts";

export type Procedure = (input: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>;

/**
 * Look up a daemon procedure by path. The path comes from the renderer, so it is validated
 * against the contract (own properties only, ending in a procedure) before it touches the client.
 */
export function resolveProcedure(
  client: DaemonClient,
  path: readonly string[],
): Procedure | undefined {
  let node: unknown = contract;
  for (const key of path) {
    if (!node || typeof node !== "object" || !Object.hasOwn(node, key)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  if (!isContractProcedure(node)) return undefined;

  let target: unknown = client;
  for (const key of path) target = (target as Record<string, unknown>)[key];
  return target as Procedure;
}
