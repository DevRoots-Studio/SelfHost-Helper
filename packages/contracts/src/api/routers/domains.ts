import { z } from "zod";
import { base } from "../meta.js";

const Id = z.string().min(1).max(64);

/** A domain an app answers on, with automatic HTTPS (ADR-0025). */
export const DomainSchema = z.object({
  id: z.string(),
  serviceId: z.string(),
  hostname: z.string(),
  /** waiting: getting a certificate · secure: serving over HTTPS · error: see message · off */
  state: z.enum(["waiting", "secure", "error", "off"]),
  message: z.string().nullable(),
});
export type Domain = z.infer<typeof DomainSchema>;

export const DomainSettingsSchema = z.object({
  /** Where Caddy listens: 80 and 443 unless the computer can't (then forward them from a router). */
  httpPort: z.number().int().min(1).max(65535),
  httpsPort: z.number().int().min(1).max(65535),
  /** Sent to the certificate authority for expiry notices; optional. */
  email: z.string().email().max(200).nullable(),
});
export type DomainSettings = z.infer<typeof DomainSettingsSchema>;

export const DEFAULT_DOMAIN_SETTINGS: DomainSettings = {
  httpPort: 80,
  httpsPort: 443,
  email: null,
};

export const DomainsStateSchema = z.object({
  settings: DomainSettingsSchema,
  caddy: z.object({
    state: z.enum(["off", "installing", "starting", "running", "failed"]),
    error: z.string().nullable(),
    version: z.string(),
  }),
});
export type DomainsState = z.infer<typeof DomainsStateSchema>;

const view = {
  access: { kind: "permission", permissions: ["EXPOSURE_VIEW"], scope: "project" },
} as const;
const manage = {
  access: { kind: "permission", permissions: ["EXPOSURE_MANAGE"], scope: "project" },
} as const;
const workspace = {
  access: { kind: "permission", permissions: ["MANAGE_WORKSPACE"], scope: "workspace" },
} as const;

export const domainsContract = {
  list: base
    .meta(view)
    .route({ method: "GET", path: "/services/{id}/domains" })
    .input(z.object({ id: Id }))
    .output(z.array(DomainSchema)),
  /** Serve the app at a domain. The domain's DNS must point at this computer. */
  add: base
    .meta(manage)
    .route({ method: "POST", path: "/services/{id}/domains" })
    .input(z.object({ id: Id, hostname: z.string().min(3).max(253) }))
    .output(DomainSchema),
  remove: base
    .meta(manage)
    .route({ method: "DELETE", path: "/services/{id}/domains/{domainId}" })
    .input(z.object({ id: Id, domainId: Id }))
    .output(z.object({ id: z.string() })),
  settings: base
    .meta(workspace)
    .route({ method: "GET", path: "/domains/settings" })
    .output(DomainsStateSchema),
  setSettings: base
    .meta(workspace)
    .route({ method: "PUT", path: "/domains/settings" })
    .input(DomainSettingsSchema)
    .output(DomainsStateSchema),
};
