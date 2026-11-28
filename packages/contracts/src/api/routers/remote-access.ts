import { z } from "zod";
import { base } from "../meta.js";

/**
 * Remote access (ADR-0010): an HTTPS listener so clients on other machines can connect. Off by
 * default; only the owner turns it on. Clients pin `fingerprint` when they pair.
 */
export const RemoteAccessSchema = z.object({
  enabled: z.boolean(),
  host: z.string(),
  port: z.number().int(),
  /** Set by `SELFHOST_REMOTE_LISTEN`; can't be changed from a client. */
  managedByEnvironment: z.boolean(),
  listening: z.boolean(),
  /** `SHA256:…` of the daemon's public key; what clients pin. */
  fingerprint: z.string(),
  error: z.string().nullable(),
});
export type RemoteAccess = z.infer<typeof RemoteAccessSchema>;

const access = {
  access: { kind: "permission", permissions: ["MANAGE_WORKSPACE"], scope: "workspace" },
} as const;

export const remoteAccessContract = {
  get: base
    .meta(access)
    .route({ method: "GET", path: "/remote-access" })
    .output(RemoteAccessSchema),
  /** Owner only. Applies immediately: the listener starts, moves or stops. */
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
};
