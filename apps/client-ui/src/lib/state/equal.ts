/**
 * Structural equality for JSON-like data (daemon responses). Lets polled atoms skip publishing
 * a value that didn't change, so subscribers don't re-render.
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const key of ka) {
    if (!Object.hasOwn(b, key)) return false;
    if (!deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) {
      return false;
    }
  }
  return true;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * Structural sharing: returns `next`, but reuses every part of `prev` that is deep-equal. When a
 * poll changes one app in a list, the other apps keep their identity, so components (and derived
 * atoms) showing them don't re-render.
 */
export function replaceEqualDeep<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  const arrays = Array.isArray(prev) && Array.isArray(next);
  if (!arrays && !(isPlainObject(prev) && isPlainObject(next))) return next;
  const p = prev as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  const keys = Object.keys(n);
  const out = (arrays ? [] : {}) as Record<string, unknown>;
  let same = arrays
    ? (prev as unknown[]).length === keys.length
    : Object.keys(p).length === keys.length;
  for (const key of keys) {
    const value = replaceEqualDeep(p[key], n[key]);
    out[key] = value;
    if (!Object.is(value, p[key]) || !Object.hasOwn(p, key)) same = false;
  }
  return (same ? prev : out) as T;
}
