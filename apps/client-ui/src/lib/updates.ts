import { useCallback, useSyncExternalStore } from "react";
import type { UpdateState } from "./broker/connect";

export type { UpdateState };

const UNSUPPORTED: UpdateState = { kind: "unsupported" };

let current: UpdateState = UNSUPPORTED;
let started = false;
const listeners = new Set<() => void>();

function set(next: UpdateState | null) {
  if (!next) return;
  current = next;
  for (const listener of listeners) listener();
}

/** Starts listening to the main process the first time anything reads the status. */
function start() {
  if (started) return;
  started = true;
  const updates = window.selfhost?.updates;
  if (!updates) return;
  updates.onChange(set);
  void updates.state().then(set, () => {});
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Ask the main process to check now; the status updates as it goes. */
async function check(): Promise<void> {
  try {
    set((await window.selfhost?.updates?.check()) ?? null);
  } catch {
    // The status already says what happened.
  }
}

function install() {
  window.selfhost?.updates?.install();
}

/** The update status from the desktop app, with the two things people can do about it. */
export function useUpdates(): { state: UpdateState; check(): Promise<void>; install(): void } {
  const state = useSyncExternalStore(
    subscribe,
    () => current,
    () => UNSUPPORTED,
  );
  return { state, check: useCallback(check, []), install: useCallback(install, []) };
}
