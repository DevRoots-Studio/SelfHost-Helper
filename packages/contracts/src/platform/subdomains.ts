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

export const SubdomainLabelSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(LABEL_RE, "Use lowercase letters, numbers, and hyphens (e.g. api, hooks)");

export const SubdomainPrefixesSchema = z
  .object({
    api: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.api),
    join: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.join),
    hooks: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.hooks),
    status: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.status),
    apps: SubdomainLabelSchema.default(DEFAULT_SUBDOMAIN_PREFIXES.apps),
  })
  .refine(
    (p) => new Set([p.api, p.join, p.hooks, p.status, p.apps]).size === SUBDOMAIN_ROLES.length,
    "Each subdomain prefix must be unique",
  );
export type SubdomainPrefixes = z.infer<typeof SubdomainPrefixesSchema>;

export const SubdomainPrefixesPatchSchema = z.object({
  api: SubdomainLabelSchema.optional(),
  join: SubdomainLabelSchema.optional(),
  hooks: SubdomainLabelSchema.optional(),
  status: SubdomainLabelSchema.optional(),
  apps: SubdomainLabelSchema.optional(),
});
export type SubdomainPrefixesPatch = z.infer<typeof SubdomainPrefixesPatchSchema>;

export const BaseDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) =>
    v
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .replace(/^\.+|\.+$/g, ""),
  )
  .refine((v) => DOMAIN_RE.test(v), "Enter a domain name like example.com or shh.example.com");

export const ResolvedSubdomainsSchema = z.object({
  baseDomain: z.string(),
  prefixes: SubdomainPrefixesSchema,
  api: z.string(),
  join: z.string(),
  hooks: z.string(),
  status: z.string(),
  appsBase: z.string(),
  appsPattern: z.string(),
});
export type ResolvedSubdomains = z.infer<typeof ResolvedSubdomainsSchema>;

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

/** Compute every concrete engine subdomain and the hosted apps namespace for a base domain. */
export function resolveSubdomains(
  baseDomain: string,
  overrides?: Partial<Record<SubdomainRole, string>>,
): ResolvedSubdomains {
  const clean = BaseDomainSchema.parse(baseDomain);
  const prefixes = resolveSubdomainPrefixes(overrides);
  const appsBase = `${prefixes.apps}.${clean}`;
  return {
    baseDomain: clean,
    prefixes,
    api: `${prefixes.api}.${clean}`,
    join: `${prefixes.join}.${clean}`,
    hooks: `${prefixes.hooks}.${clean}`,
    status: `${prefixes.status}.${clean}`,
    appsBase,
    appsPattern: `*.${appsBase}`,
  };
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

export type EngineSubdomainRole = "api" | "join" | "hooks" | "status";

/** Classify an incoming HTTP `Host` header against the configured engine subdomains. */
export function classifySubdomainHost(
  hostHeader: string | undefined,
  subdomains: Pick<ResolvedSubdomains, "api" | "join" | "hooks" | "status"> | null | undefined,
): EngineSubdomainRole | "unknown" {
  if (!hostHeader || !subdomains) return "unknown";
  const host = hostHeader.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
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
