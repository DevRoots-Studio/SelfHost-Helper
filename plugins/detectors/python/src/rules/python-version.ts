/** Python versions a plan may pick, newest first (all still get security fixes). */
export const SUPPORTED_PYTHONS = ["3.13", "3.12", "3.11", "3.10"] as const;
export const DEFAULT_PYTHON = SUPPORTED_PYTHONS[0];

export interface PythonVersion {
  /** "3.12" or "3.12.4": a uv request, and a `python:<version>-slim` image tag. */
  version: string;
  source: ".python-version" | "requires-python" | "default";
}

const minor = (v: string) => /^(\d+)\.(\d+)/.exec(v);
const cmp = (a: string, b: string) => {
  const [, aMaj = "0", aMin = "0"] = minor(a) ?? [];
  const [, bMaj = "0", bMin = "0"] = minor(b) ?? [];
  return Number(aMaj) - Number(bMaj) || Number(aMin) - Number(bMin);
};

/** Does `version` ("3.12") satisfy one PEP 440 clause (">=3.10", "<3.13", "~=3.11", "==3.12.*")? */
function satisfies(version: string, clause: string): boolean {
  const m = /^(~=|==|!=|>=|<=|>|<)\s*([\d.*]+)$/.exec(clause.trim());
  if (!m?.[1] || !m[2]) return true; // unknown form: don't rule anything out
  const [, op, raw] = m;
  const bound = raw.replace(/\.\*$/, "");
  const c = cmp(version, bound);
  switch (op) {
    case ">=":
      return c >= 0;
    case ">":
      // ">3.10" still allows 3.10.1; compare minors only, so 3.10 counts when patch-level.
      return bound.split(".").length > 2 ? c >= 0 : c > 0;
    case "<=":
      return c <= 0;
    case "<":
      return c < 0;
    case "==":
      return c === 0;
    case "!=":
      return c !== 0;
    case "~=": {
      // ~=3.10 means >=3.10, ==3.*; ~=3.10.2 means >=3.10.2, ==3.10.*
      const parts = bound.split(".");
      return parts.length > 2 ? c === 0 : c >= 0 && minor(version)?.[1] === parts[0];
    }
    default:
      return true;
  }
}

/** The newest supported Python a `requires-python` range allows, or undefined. */
export function pickForRange(range: string): string | undefined {
  const clauses = range.split(",").filter((c) => c.trim());
  return SUPPORTED_PYTHONS.find((v) => clauses.every((c) => satisfies(v, c)));
}

/** From `.python-version`, then `requires-python`, else the newest supported one. */
export function resolvePythonVersion(opts: {
  pythonVersionFile?: string | undefined;
  requiresPython?: unknown;
}): PythonVersion {
  const pinned = opts.pythonVersionFile
    ?.split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#"));
  // CPython only ("3.12", "3.12.4", "cpython-3.12"); "pypy3.10" and the like aren't managed.
  const plain = pinned && /^(?:cpython-)?(\d+\.\d+(?:\.\d+)?)$/.exec(pinned)?.[1];
  if (plain) return { version: plain, source: ".python-version" };
  if (typeof opts.requiresPython === "string") {
    const picked = pickForRange(opts.requiresPython);
    if (picked) return { version: picked, source: "requires-python" };
  }
  return { version: DEFAULT_PYTHON, source: "default" };
}
