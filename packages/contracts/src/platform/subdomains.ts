import { z } from "zod";

/**
 * Purpose-built workspace subdomains (ADR-0060).
 *
 * When the engine is exposed over a named Cloudflare tunnel under a base domain (e.g.
 * `shh.example.com`), each external-facing surface gets its own subdomain so security policies,
 * TLS verification, and routing boundaries stay cleanly separated.
 */
export const SUBDOMAIN_ROLES = ["api", "join", "hooks", "status", "apps"] as const;
export type SubdomainRole = (typeof SUBDOMAIN_ROLES)[number];

export interface SubdomainSpec {
  readonly role: SubdomainRole;
  readonly defaultPrefix: string;
  readonly title: string;
  /** Why this surface has its own subdomain in SelfHost Helper. */
  readonly reason: string;
  /** `"engine"` routes to the daemon itself; `"apps"` is a namespace for hosted user apps. */
  readonly surface: "engine" | "apps";
}

export const SUBDOMAIN_SPECS: readonly SubdomainSpec[] = [
  {
    role: "api",
    defaultPrefix: "api",
    title: "Engine API & live streams",
    reason:
      "Desktop clients and the CLI connect here for authenticated API calls and SSE events, isolated so you can apply Cloudflare Access or WAF rules independently of webhooks and apps.",
    surface: "engine",
  },
  {
    role: "join",
    defaultPrefix: "join",
    title: "Workspace invitations",
    reason:
      "Serves clickable HTTPS invite links that work in chat and email, launch the desktop app, and show the CLI command. Blocks API and webhook routes.",
    surface: "engine",
  },
  {
    role: "hooks",
    defaultPrefix: "hooks",
    title: "Git webhooks",
    reason:
      "Receives signed push-to-deploy deliveries from GitHub, GitLab, Gitea, Forgejo, and Bitbucket over CA-verified HTTPS with SSL verification on. Blocks API and invite routes.",
    surface: "engine",
  },
  {
    role: "status",
    defaultPrefix: "status",
    title: "Public status & health",
    reason:
      "Lightweight reachability check for uptime monitors without exposing workspace data, API routes, or webhooks.",
    surface: "engine",
  },
  {
    role: "apps",
    defaultPrefix: "apps",
    title: "Hosted apps namespace",
    reason:
      "Dedicated parent domain (<app>.apps.<domain>) for hosted user apps so they never collide with engine hostnames or share cookie scope with the API.",
    surface: "apps",
  },
] as const;

export const DEFAULT_SUBDOMAIN_PREFIXES: Record<SubdomainRole, string> = {
  api: "api",
  join: "join",
  hooks: "hooks",
  status: "status",
  apps: "apps",
};

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const GLOB_PATTERN_RE = /^[a-z0-9.*?_-]+$/;
const UNSAFE_REGEX_RE = /\([^)]*(?:[+*]|\|)[^)]*\)[+*{]/;

export const SubdomainLabelSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(LABEL_RE, "Use lowercase letters, numbers, and hyphens (e.g. api, hooks)");

/**
 * The `apps` prefix may be a DNS label (e.g. `apps` → `*.apps.<domain>`) or empty (`""` → apps
 * live directly under `*.<domain>`).
 */
export const AppsSubdomainLabelSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine(
    (v) => v === "" || LABEL_RE.test(v),
    "Use lowercase letters, numbers, and hyphens, or leave empty for *.<domain>",
  );

export const SubdomainPrefixesSchema = z
  .object({
    api: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.api),
    join: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.join),
    hooks: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.hooks),
    status: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.status),
    apps: AppsSubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.apps),
  })
  .refine((p) => {
    const nonEmpty = [p.api, p.join, p.hooks, p.status, p.apps].filter((v) => v !== "");
    return new Set(nonEmpty).size === nonEmpty.length;
  }, "Each subdomain prefix must be unique");
export type SubdomainPrefixes = z.infer<typeof SubdomainPrefixesSchema>;

export const SubdomainPrefixesPatchSchema = z.object({
  api: SubdomainLabelSchema.optional(),
  join: SubdomainLabelSchema.optional(),
  hooks: SubdomainLabelSchema.optional(),
  status: SubdomainLabelSchema.optional(),
  apps: AppsSubdomainLabelSchema.optional(),
});
export type SubdomainPrefixesPatch = z.infer<typeof SubdomainPrefixesPatchSchema>;

function cleanDomainLike(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");
}

export const BaseDomainSchema = z
  .string()
  .transform((v) =>
    cleanDomainLike(v)
      .replace(/^\*\./, "")
      .replace(/^\.+|\.+$/g, ""),
  )
  .refine((v) => DOMAIN_RE.test(v), "Enter a domain name like example.com or shh.example.com");

/**
 * Accepts either a plain base domain (`workspace1.example.com`) or a wildcard workspace domain
 * (`*.workspace1.example.com`, which places hosted apps directly under `*.workspace1.example.com`).
 */
export const WorkspaceDomainInputSchema = z
  .string()
  .transform((v) => {
    const cleaned = cleanDomainLike(v);
    const wildcard = cleaned.startsWith("*.");
    const stripped = (wildcard ? cleaned.slice(2) : cleaned).replace(/^\.+|\.+$/g, "");
    return wildcard ? `*.${stripped}` : stripped;
  })
  .refine(
    (v) => DOMAIN_RE.test(v.startsWith("*.") ? v.slice(2) : v),
    "Enter a domain or wildcard like workspace1.example.com or *.workspace1.example.com",
  );

export const ExactHostnameSchema = z
  .string()
  .transform((v) => cleanDomainLike(v).replace(/^\.+|\.+$/g, ""))
  .refine((v) => DOMAIN_RE.test(v), "Enter a hostname like api.example.com");

export const AppsDomainOverrideSchema = z
  .string()
  .transform((v) =>
    cleanDomainLike(v)
      .replace(/^\*\./, "")
      .replace(/^\.+|\.+$/g, ""),
  )
  .refine((v) => DOMAIN_RE.test(v), "Enter a domain or wildcard like *.workspace1.example.com");

/** Exact per-role hostname overrides (null clears an existing override). */
export const SubdomainOverridesSchema = z.object({
  api: ExactHostnameSchema.nullable().optional(),
  join: ExactHostnameSchema.nullable().optional(),
  hooks: ExactHostnameSchema.nullable().optional(),
  status: ExactHostnameSchema.nullable().optional(),
  apps: AppsDomainOverrideSchema.nullable().optional(),
});
export type SubdomainOverrides = z.infer<typeof SubdomainOverridesSchema>;

export interface CompiledAppHostPattern {
  readonly raw: string;
  readonly kind: "glob" | "regex";
  test(hostname: string): boolean;
}

function normalizeHostnameCandidate(input: string): string {
  return cleanDomainLike(input).replace(/\.$/, "");
}

/**
 * Linear-time / bounded-DP glob matcher for DNS hostnames (no regex backtracking).
 * - `**` matches one or more `[a-z0-9.-]` characters (crosses dots)
 * - `*` matches one or more `[a-z0-9-]` characters (single label, does not cross `.`)
 * - `?` matches a single `[a-z0-9-]` character
 */
function matchHostnameGlob(glob: string, hostname: string): boolean {
  const tokens: (
    { kind: "deep" } | { kind: "star" } | { kind: "q" } | { kind: "lit"; ch: string }
  )[] = [];
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        tokens.push({ kind: "deep" });
        i++;
      } else {
        tokens.push({ kind: "star" });
      }
    } else if (ch === "?") {
      tokens.push({ kind: "q" });
    } else {
      tokens.push({ kind: "lit", ch });
    }
  }

  const m = tokens.length;
  const n = hostname.length;
  let prev = new Uint8Array(n + 1);
  prev[0] = 1;

  for (let i = 0; i < m; i++) {
    const tok = tokens[i]!;
    const curr = new Uint8Array(n + 1);
    if (tok.kind === "deep") {
      // Matches 1+ chars from [a-z0-9.-]
      let seenPrev = false;
      for (let j = 0; j < n; j++) {
        if (prev[j]) seenPrev = true;
        const c = hostname[j]!;
        if (seenPrev && /[a-z0-9.-]/.test(c)) {
          curr[j + 1] = 1;
        } else {
          seenPrev = false;
        }
      }
    } else if (tok.kind === "star") {
      // Matches 1+ chars from [a-z0-9-] (cannot cross '.')
      let seenPrev = false;
      for (let j = 0; j < n; j++) {
        if (prev[j]) seenPrev = true;
        const c = hostname[j]!;
        if (seenPrev && /[a-z0-9-]/.test(c)) {
          curr[j + 1] = 1;
        } else {
          seenPrev = false;
        }
      }
    } else if (tok.kind === "q") {
      for (let j = 0; j < n; j++) {
        if (prev[j] && /[a-z0-9-]/.test(hostname[j]!)) curr[j + 1] = 1;
      }
    } else {
      for (let j = 0; j < n; j++) {
        if (prev[j] && hostname[j] === tok.ch) curr[j + 1] = 1;
      }
    }
    prev = curr;
  }
  return prev[n] === 1;
}

/**
 * Parse a workspace app hostname pattern.
 *
 * - Glob syntax (default): `*.workspace1.domain.com` (single label), `**.workspace1.domain.com`
 *   (nested labels), `*-staging.workspace1.domain.com`, `app?.domain.com`.
 * - Regex syntax: `/^[a-z0-9-]+\.workspace1\.domain\.com$/` (optional trailing `i` flag; DNS
 *   matching is always case-insensitive).
 */
export function parseAppHostPattern(
  pattern: string,
): { ok: true; compiled: CompiledAppHostPattern } | { ok: false; error: string } {
  const raw = pattern.trim();
  if (!raw) return { ok: false, error: "Enter a wildcard or regex pattern." };
  if (raw.length > 256) return { ok: false, error: "Pattern must be 256 characters or fewer." };

  if (raw.startsWith("/")) {
    const match = /^\/(.+)\/([a-z]*)$/i.exec(raw);
    if (!match) {
      return {
        ok: false,
        error:
          "Regex patterns must start and end with / (for example /^[a-z0-9-]+\\.example\\.com$/).",
      };
    }
    const [, body, flags] = match;
    if (!body) return { ok: false, error: "Regex pattern cannot be empty." };
    if (flags && /[^i]/.test(flags)) {
      return {
        ok: false,
        error: "Only the case-insensitive /i flag is supported for host regexes.",
      };
    }
    if (UNSAFE_REGEX_RE.test(body)) {
      return {
        ok: false,
        error:
          "Avoid nested quantifiers or repeated alternations like (a+)+ or (a|aa)+ in hostname regex patterns.",
      };
    }
    try {
      const re = new RegExp(body, "i");
      return {
        ok: true,
        compiled: {
          raw,
          kind: "regex",
          test: (hostname) => {
            const clean = normalizeHostnameCandidate(hostname);
            return clean.length > 0 && clean.length <= 253 && re.test(clean);
          },
        },
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error ? `Invalid regex: ${error.message}` : "Invalid regex pattern.",
      };
    }
  }

  const glob = cleanDomainLike(raw).replace(/^\.+|\.+$/g, "");
  if (!glob || !glob.includes(".")) {
    return {
      ok: false,
      error: "Wildcard patterns must include a domain (for example *.workspace1.example.com).",
    };
  }
  if (!GLOB_PATTERN_RE.test(glob)) {
    return {
      ok: false,
      error:
        "Use domain characters with * or ? wildcards, or wrap a regular expression in /slashes/.",
    };
  }
  return {
    ok: true,
    compiled: {
      raw: glob,
      kind: "glob",
      test: (hostname) => {
        const clean = normalizeHostnameCandidate(hostname);
        return clean.length > 0 && clean.length <= 253 && matchHostnameGlob(glob, clean);
      },
    },
  };
}

export const AppHostPatternSchema = z
  .string()
  .trim()
  .min(1, "Enter a wildcard or regex pattern")
  .max(256, "Pattern must be 256 characters or fewer")
  .superRefine((value, ctx) => {
    const parsed = parseAppHostPattern(value);
    if (!parsed.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error });
    }
  })
  .transform((value) => {
    const parsed = parseAppHostPattern(value);
    return parsed.ok ? parsed.compiled.raw : value.trim();
  });

export const ResolvedSubdomainsSchema = z.object({
  baseDomain: z.string(),
  prefixes: SubdomainPrefixesSchema,
  overrides: SubdomainOverridesSchema.optional(),
  api: z.string(),
  join: z.string(),
  hooks: z.string(),
  status: z.string(),
  appsBase: z.string(),
  appsPattern: z.string(),
  /** Optional custom glob or regex pattern for allowed app hostnames in this workspace. */
  appHostPattern: z.string().nullable().optional(),
});
export type ResolvedSubdomains = z.infer<typeof ResolvedSubdomainsSchema>;

/** Parse a workspace domain input, detecting leading `*.` wildcard intent. */
export function parseWorkspaceDomain(
  input: string,
): { baseDomain: string; wildcardApps: boolean } | undefined {
  const parsed = WorkspaceDomainInputSchema.safeParse(input);
  if (!parsed.success) return undefined;
  const wildcardApps = parsed.data.startsWith("*.");
  return {
    baseDomain: wildcardApps ? parsed.data.slice(2) : parsed.data,
    wildcardApps,
  };
}

/** Clean a user-entered base domain, or return undefined when invalid. */
export function normalizeBaseDomain(input: string): string | undefined {
  const parsed = BaseDomainSchema.safeParse(input);
  return parsed.success ? parsed.data : undefined;
}

/** Merge optional prefix overrides with defaults and validate uniqueness. */
export function resolveSubdomainPrefixes(
  overrides?: Partial<Record<SubdomainRole, string>>,
): SubdomainPrefixes {
  const merged = {
    api: overrides?.api ?? DEFAULT_SUBDOMAIN_PREFIXES.api,
    join: overrides?.join ?? DEFAULT_SUBDOMAIN_PREFIXES.join,
    hooks: overrides?.hooks ?? DEFAULT_SUBDOMAIN_PREFIXES.hooks,
    status: overrides?.status ?? DEFAULT_SUBDOMAIN_PREFIXES.status,
    apps: overrides?.apps ?? DEFAULT_SUBDOMAIN_PREFIXES.apps,
  };
  return SubdomainPrefixesSchema.parse(merged);
}

export interface ResolveSubdomainsOptions {
  overrides?: SubdomainOverrides;
  appHostPattern?: string | null;
}

/** Compute every concrete engine subdomain and the hosted apps namespace for a base domain. */
export function resolveSubdomains(
  baseDomain: string,
  prefixOverrides?: Partial<Record<SubdomainRole, string>>,
  options?: ResolveSubdomainsOptions,
): ResolvedSubdomains {
  const parsed = parseWorkspaceDomain(baseDomain);
  if (!parsed) {
    // Throw the standard Zod error message for invalid domains.
    BaseDomainSchema.parse(baseDomain);
    throw new Error("Invalid base domain");
  }
  const clean = parsed.baseDomain;
  const effectivePrefixesInput: Partial<Record<SubdomainRole, string>> = {
    ...(parsed.wildcardApps && prefixOverrides?.apps === undefined ? { apps: "" } : {}),
    ...prefixOverrides,
  };
  const prefixes = resolveSubdomainPrefixes(effectivePrefixesInput);

  const parsedOverrides = options?.overrides
    ? SubdomainOverridesSchema.parse(options.overrides)
    : undefined;
  const cleanOverrides: SubdomainOverrides = {};
  if (parsedOverrides) {
    for (const role of SUBDOMAIN_ROLES) {
      const value = parsedOverrides[role];
      if (typeof value === "string" && value.length > 0) {
        cleanOverrides[role] = value;
      }
    }
  }
  const hasOverrides = Object.keys(cleanOverrides).length > 0;

  const api = cleanOverrides.api ?? `${prefixes.api}.${clean}`;
  const join = cleanOverrides.join ?? `${prefixes.join}.${clean}`;
  const hooks = cleanOverrides.hooks ?? `${prefixes.hooks}.${clean}`;
  const status = cleanOverrides.status ?? `${prefixes.status}.${clean}`;

  if (new Set([api, join, hooks, status]).size !== 4) {
    throw new Error(
      "Each engine subdomain (api, join, hooks, status) must resolve to a unique hostname",
    );
  }

  const appsBase = cleanOverrides.apps ?? (prefixes.apps ? `${prefixes.apps}.${clean}` : clean);
  const appsPattern = `*.${appsBase}`;

  const rawPattern = options?.appHostPattern?.trim();
  const appHostPattern = rawPattern ? AppHostPatternSchema.parse(rawPattern) : null;

  return {
    baseDomain: clean,
    prefixes,
    ...(hasOverrides ? { overrides: cleanOverrides } : {}),
    api,
    join,
    hooks,
    status,
    appsBase,
    appsPattern,
    appHostPattern,
  };
}

/** The active pattern used to validate app hostnames in a workspace. */
export function activeAppHostPattern(
  subdomains: Pick<ResolvedSubdomains, "appsPattern" | "appHostPattern">,
): string {
  return subdomains.appHostPattern ?? subdomains.appsPattern;
}

/** Suggested hostname for a hosted app under the workspace's `apps` namespace. */
export function appSubdomainFor(
  subdomains: Pick<ResolvedSubdomains, "appsBase">,
  slug: string,
): string {
  const clean = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
  return `${clean || "app"}.${subdomains.appsBase}`;
}

/**
 * Validated app hostname suggestion that avoids reserved engine subdomains (e.g. an app named
 * `"api"` on `*.example.com`) and respects `appHostPattern`. Returns `null` if no safe candidate
 * satisfies the active workspace pattern.
 */
export function suggestedAppSubdomain(
  subdomains: ResolvedSubdomains | null | undefined,
  slug: string,
): string | null {
  if (!subdomains) return null;
  const primary = appSubdomainFor(subdomains, slug);
  if (checkAppHostname(primary, subdomains).ok) return primary;
  const clean = slug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 58);
  const fallback = `${clean || "my"}-app.${subdomains.appsBase}`;
  if (checkAppHostname(fallback, subdomains).ok) return fallback;
  return null;
}

export type EngineSubdomainRole = "api" | "join" | "hooks" | "status";

/** Classify an incoming HTTP `Host` header against the configured engine subdomains. */
export function classifySubdomainHost(
  hostHeader: string | undefined,
  subdomains: Pick<ResolvedSubdomains, "api" | "join" | "hooks" | "status"> | null | undefined,
): EngineSubdomainRole | "unknown" {
  if (!hostHeader || !subdomains) return "unknown";
  const host = normalizeHostnameCandidate(hostHeader);
  if (host === subdomains.api) return "api";
  if (host === subdomains.join) return "join";
  if (host === subdomains.hooks) return "hooks";
  if (host === subdomains.status) return "status";
  return "unknown";
}

/** Returns the reserved engine role if `hostname` collides with an engine subdomain. */
export function reservedEngineSubdomain(
  hostname: string,
  subdomains: Pick<ResolvedSubdomains, "api" | "join" | "hooks" | "status"> | null | undefined,
): EngineSubdomainRole | undefined {
  const role = classifySubdomainHost(hostname, subdomains);
  return role === "unknown" ? undefined : role;
}

export type AppHostnameCheck =
  | { readonly ok: true; readonly pattern: string }
  | {
      readonly ok: false;
      readonly reason: "reserved";
      readonly role: EngineSubdomainRole;
      readonly message: string;
    }
  | {
      readonly ok: false;
      readonly reason: "pattern-mismatch";
      readonly pattern: string;
      readonly message: string;
    };

/**
 * Validate a candidate app hostname against the workspace's reserved engine subdomains and
 * configured app hostname pattern (default `appsPattern` or custom `appHostPattern`).
 */
export function checkAppHostname(
  hostname: string,
  subdomains: ResolvedSubdomains | null | undefined,
): AppHostnameCheck {
  if (!subdomains) return { ok: true, pattern: "" };
  const clean = normalizeHostnameCandidate(hostname);
  if (!clean) return { ok: true, pattern: activeAppHostPattern(subdomains) };

  const reserved = reservedEngineSubdomain(clean, subdomains);
  if (reserved) {
    return {
      ok: false,
      reason: "reserved",
      role: reserved,
      message: `${clean} is reserved by the engine (${reserved} subdomain). Use a hostname like ${appSubdomainFor(subdomains, "my-app")} instead.`,
    };
  }

  const pattern = activeAppHostPattern(subdomains);
  const compiled = parseAppHostPattern(pattern);
  if (compiled.ok && !compiled.compiled.test(clean)) {
    return {
      ok: false,
      reason: "pattern-mismatch",
      pattern,
      message: `${clean} doesn't match this workspace's app domain pattern (${pattern}).`,
    };
  }

  return { ok: true, pattern };
}
