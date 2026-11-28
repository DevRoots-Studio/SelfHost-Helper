import { Atom } from "effect/reactivity";

/**
 * A per-device preference in an atom, saved to local storage (ADR-0035). Storage can be
 * unavailable (private mode, cleared data); the atom then just keeps the value in memory.
 */
export function persisted<T>(
  key: string,
  fallback: T,
  parse: (raw: unknown) => T | undefined,
): Atom.Writable<T, T> {
  const storageKey = `selfhost:${key}`;
  const read = (): T => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw === null ? fallback : (parse(JSON.parse(raw)) ?? fallback);
    } catch {
      return fallback;
    }
  };
  return Atom.writable(read, (ctx, value: T) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      // Not saved; still applies for this session.
    }
    ctx.setSelf(value);
  }).pipe(Atom.keepAlive, Atom.withLabel(`persisted:${key}`));
}
