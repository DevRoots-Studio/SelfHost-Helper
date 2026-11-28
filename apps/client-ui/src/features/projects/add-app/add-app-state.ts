import { Atom } from "effect/reactivity";
import { appRegistry } from "../../../lib/state/registry";

/** Whether the Add app pop-up is open (one per window). */
export const addAppOpenAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("add-app"));

export const openAddApp = () => appRegistry.set(addAppOpenAtom, true);
export const closeAddApp = () => appRegistry.set(addAppOpenAtom, false);
