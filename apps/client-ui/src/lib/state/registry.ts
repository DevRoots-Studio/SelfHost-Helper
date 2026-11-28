import { AtomRegistry } from "effect/reactivity";
import type { Atom } from "effect/reactivity";

/**
 * The window's one atom registry (ADR-0035). Components read it through React context; actions
 * use it directly to refresh data after a change.
 */
export const appRegistry = AtomRegistry.make({ defaultIdleTTL: 30_000 });

/** Reload atoms now (after a change the user made). */
export function refresh(...atoms: Atom.Atom<unknown>[]): void {
  for (const atom of atoms) appRegistry.refresh(atom);
}
