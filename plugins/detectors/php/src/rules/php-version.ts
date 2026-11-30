/** PHP minors with a managed build, newest first (ADR-0044). */
export const SUPPORTED_PHPS = ["8.5", "8.4", "8.3"] as const;
/** Picked when anything goes: the newest that every major framework supports. */
export const DEFAULT_PHP = "8.4";

export interface PhpVersion {
  /** "8.4" or "8.3.12": the managed minor, and the `php:<version>-cli` image tag. */
  version: string;
  source: ".php-version" | "config.platform.php" | "require.php" | "default";
}

const parts = (v: string) => {
  const m = /^(\d+)(?:\.(\d+|\*|x))?(?:\.(\d+|\*|x))?/.exec(v.trim());
  if (!m) return undefined;
  const num = (s: string | undefined) =>
    s === undefined || s === "*" || s === "x" ? undefined : Number(s);
  return { major: Number(m[1]), minor: num(m[2]), patch: num(m[3]) };
};

/** Compare minor `v` ("8.4") with a bound, at the bound's precision (minor at most). */
const cmp = (v: string, bound: string) => {
  const a = parts(v)!;
  const b = parts(bound)!;
  return a.major - b.major || (a.minor ?? 0) - (b.minor ?? 0);
};

/** Does minor `v` satisfy one Composer clause ("^8.1", "~8.2", ">=8.1", "8.3.*", "<8.5")? */
function clause(v: string, raw: string): boolean {
  const c = raw.trim().replace(/^v/, "");
  if (!c || c === "*") return true;
  const m = /^(\^|~|>=|<=|>|<|==?|!=)?\s*v?([\d.*x]+)$/.exec(c);
  if (!m?.[2]) return true; // unknown form: don't rule anything out
  const op = m[1] ?? "";
  const bound = parts(m[2]);
  const mine = parts(v);
  if (!bound || !mine) return true;
  switch (op) {
    case "^":
      return mine.major === bound.major && (mine.minor ?? 0) >= (bound.minor ?? 0);
    case "~":
      // ~8.2 means >=8.2 <9; ~8.2.3 means >=8.2.3 <8.3.
      return bound.patch !== undefined
        ? mine.major === bound.major && mine.minor === bound.minor
        : mine.major === bound.major && (mine.minor ?? 0) >= (bound.minor ?? 0);
    case ">=":
      return cmp(v, m[2]) >= 0;
    case ">":
      // ">8.1.2" still allows 8.1.3; at minor precision only ">8.1" leaves 8.1 out.
      return bound.patch !== undefined ? cmp(v, m[2]) >= 0 : cmp(v, m[2]) > 0;
    case "<=":
      return cmp(v, m[2]) <= 0;
    case "<":
      // "<8.4" leaves 8.4 out; "<8.4.5" lets 8.4 in (its earlier patches).
      return bound.patch !== undefined && bound.patch > 0 ? cmp(v, m[2]) <= 0 : cmp(v, m[2]) < 0;
    case "!=":
      return true;
    default:
      // "8.3", "8.3.*", "8.3.4", "=8.3": that minor (or that major for "8" / "8.*").
      return bound.minor === undefined
        ? mine.major === bound.major
        : mine.major === bound.major && mine.minor === bound.minor;
  }
}

/** Does minor `v` satisfy a whole constraint ("^8.1 || ^8.2", ">=8.1 <8.4", ">=8.1,<8.4")? */
export function satisfies(v: string, constraint: string): boolean {
  return constraint.split(/\s*\|\|?\s*/).some((alt) =>
    alt
      .replace(/\s*(>=|<=|>|<|\^|~|!=|==?)\s*/g, " $1")
      .split(/[\s,]+/)
      .filter(Boolean)
      .every((c) => clause(v, c)),
  );
}

/** The supported PHP a constraint allows: the default if it can, else the newest that fits. */
export function pickForConstraint(constraint: string): string | undefined {
  if (satisfies(DEFAULT_PHP, constraint)) return DEFAULT_PHP;
  return SUPPORTED_PHPS.find((v) => satisfies(v, constraint));
}

/** From `.php-version`, then composer.json's `config.platform.php`, then `require.php`. */
export function resolvePhpVersion(opts: {
  phpVersionFile?: string | undefined;
  platformPhp?: unknown;
  requirePhp?: unknown;
}): PhpVersion {
  const pinned = /^\d+\.\d+(?:\.\d+)?/.exec(
    opts.phpVersionFile
      ?.split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#")) ?? "",
  )?.[0];
  if (pinned) return { version: pinned, source: ".php-version" };
  const platform =
    typeof opts.platformPhp === "string"
      ? /^\d+\.\d+(?:\.\d+)?/.exec(opts.platformPhp)?.[0]
      : undefined;
  if (platform) return { version: platform, source: "config.platform.php" };
  if (typeof opts.requirePhp === "string") {
    const picked = pickForConstraint(opts.requirePhp);
    if (picked) return { version: picked, source: "require.php" };
    // Nothing managed fits: the version it asks for, so the plan says so honestly.
    const asked = /(\d+\.\d+)/.exec(opts.requirePhp)?.[1];
    if (asked) return { version: asked, source: "require.php" };
  }
  return { version: DEFAULT_PHP, source: "default" };
}
