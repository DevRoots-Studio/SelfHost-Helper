import { z } from "zod";
import {
  AppHostPatternSchema,
  ResolvedSubdomainsSchema,
  SubdomainOverridesSchema,
  SubdomainPrefixesPatchSchema,
  WorkspaceDomainInputSchema,
} from "../../platform/subdomains.js";
import { base } from "../meta.js";

export const RemoteTunnelModeSchema = z.enum(["off", "quick", "token"]);
export type RemoteTunnelMode = z.infer<typeof RemoteTunnelModeSchema>;

export const RemoteTunnelStateSchema = z.enum([
  "off",
  "installing",
  "starting",
  "online",
  "failed",
]);
export type RemoteTunnelState = z.infer<typeof RemoteTunnelStateSchema>;

/**
 * Engine-level Cloudflare Tunnel state (ADR-0020, ADR-0060): makes the workspace reachable from
 * anywhere without port forwarding, optionally fanning out across purpose-built subdomains.
 */
export const RemoteTunnelStatusSchema = z.object({
  mode: RemoteTunnelModeSchema,
  configured: z.boolean(),
  /** Starts again whenever the engine starts. */
  autoStart: z.boolean(),
  state: RemoteTunnelStateSchema,
  /** Public HTTPS origin for remote desktop apps and the CLI. */
  apiUrl: z.string().nullable(),
  /** Public HTTPS origin for clickable workspace invite links. */
  joinUrl: z.string().nullable(),
  /** Public HTTPS origin for Git push-to-deploy webhooks. */
  hooksUrl: z.string().nullable(),
  /** Public HTTPS origin for uptime/health checks. */
  statusUrl: z.string().nullable(),
  /** Resolved purpose-built subdomains when a base domain is configured. */
  subdomains: ResolvedSubdomainsSchema.nullable(),
  /** Local loopback origin that cloudflared forwards to (e.g. `https://127.0.0.1:7443`). */
  originUrl: z.string().nullable(),
  error: z.string().nullable(),
  /** Last lines from cloudflared. */
  logs: z.array(z.string()),
});
export type RemoteTunnelStatus = z.infer<typeof RemoteTunnelStatusSchema>;

/**
 * Non-sensitive workspace tunnel & domain pattern summary readable by any workspace member so app
 * Tunnel and Domains views can suggest matching hostnames and warn about reserved subdomains.
 */
export const WorkspaceDomainsSummarySchema = z.object({
  tunnelMode: RemoteTunnelModeSchema,
  tunnelState: RemoteTunnelStateSchema,
  subdomains: ResolvedSubdomainsSchema.nullable(),
});
export type WorkspaceDomainsSummary = z.infer<typeof WorkspaceDomainsSummarySchema>;

/**
 * Remote access (ADR-0010, ADR-0060): direct HTTPS listener and/or Cloudflare Tunnel so clients
 * on other machines (and other networks) can connect. Off by default; only the owner changes it.
 */
export const RemoteAccessSchema = z.object({
  enabled: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  /** Set by `SELFHOST_REMOTE_LISTEN`; can't be changed from a client. */
  managedByEnvironment: z.boolean(),
  listening: z.boolean(),
  /** `SHA256:…` of the daemon's public key; what direct clients pin. */
  fingerprint: z.string(),
  error: z.string().nullable(),
  /** Engine-level Cloudflare Tunnel for internet reachability and purpose-built subdomains. */
  tunnel: RemoteTunnelStatusSchema,
});
export type RemoteAccess = z.infer<typeof RemoteAccessSchema>;

const access = {
  access: { kind: "permission", permissions: ["MANAGE_WORKSPACE"], scope: "workspace" },
} as const;
const viewWorkspace = {
  access: { kind: "permission", permissions: ["VIEW_WORKSPACE"], scope: "workspace" },
} as const;

export const remoteAccessContract = {
  get: base
    .meta(access)
    .route({ method: "GET", path: "/remote-access" })
    .output(RemoteAccessSchema),
  /** Read-only workspace domain pattern & tunnel state for any member. */
  subdomains: base
    .meta(viewWorkspace)
    .route({ method: "GET", path: "/remote-access/subdomains" })
    .output(WorkspaceDomainsSummarySchema),
  /** Owner only. Applies immediately: the direct listener starts, moves or stops. */
  update: base
    .meta(access)
    .route({ method: "PATCH", path: "/remote-access" })
    .input(
      z.object({
        enabled: z.boolean(),
        host: z.string().min(1).max(255).optional(),
        port: z.number().int().min(1).max(65535).optional(),
      }),
    )
    .output(RemoteAccessSchema),
  /**
   * Owner only. Start (or reconfigure) the engine's Cloudflare Tunnel. `quick` needs no account;
   * `token` runs a named tunnel with purpose-built subdomains under `baseDomain`.
   */
  startTunnel: base
    .meta(access)
    .route({ method: "POST", path: "/remote-access/tunnel" })
    .input(
      z.object({
        mode: z.enum(["quick", "token"]),
        token: z.string().trim().min(20).max(4000).optional(),
        baseDomain: WorkspaceDomainInputSchema.optional(),
        prefixes: SubdomainPrefixesPatchSchema.optional(),
        overrides: SubdomainOverridesSchema.optional(),
        appHostPattern: AppHostPatternSchema.nullable().optional(),
        autoStart: z.boolean().default(true),
      }),
    )
    .output(RemoteAccessSchema),
  /** Owner only. Stop the running engine tunnel (keeps saved token and subdomains). */
  stopTunnel: base
    .meta(access)
    .route({ method: "POST", path: "/remote-access/tunnel/stop" })
    .output(RemoteAccessSchema),
  /** Owner only. Stop and forget the engine tunnel, including its saved token and subdomains. */
  removeTunnel: base
    .meta(access)
    .route({ method: "DELETE", path: "/remote-access/tunnel" })
    .output(RemoteAccessSchema),
  /**
   * Owner only. Live-update the workspace's base domain, subdomain prefixes, exact overrides, and
   * app hostname pattern without re-entering a token or stopping the tunnel.
   */
  updateSubdomains: base
    .meta(access)
    .route({ method: "PATCH", path: "/remote-access/subdomains" })
    .input(
      z.object({
        baseDomain: WorkspaceDomainInputSchema.nullable(),
        prefixes: SubdomainPrefixesPatchSchema.optional(),
        overrides: SubdomainOverridesSchema.optional(),
        appHostPattern: AppHostPatternSchema.nullable().optional(),
      }),
    )
    .output(RemoteAccessSchema),
};
