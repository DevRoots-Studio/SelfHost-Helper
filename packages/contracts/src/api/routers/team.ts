import { z } from "zod";
import { DeviceInfoSchema, SessionOutputSchema, SetupCodeSchema } from "./auth.js";
import { base } from "../meta.js";

/** Permission bitfield on the wire: a decimal string (ADR-0009). */
export const PermissionBitsSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/, "Invalid permission bitfield");

/** Invite codes use the same human-friendly format as setup codes. */
export const InviteCodeSchema = SetupCodeSchema;

const Id = z.string().min(1).max(64);

/** Booleans arrive as strings in query parameters; never use z.coerce.boolean ("false" → true). */
const QueryBoolean = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((v) => v === "true"),
]);

export const RoleSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string().nullable(),
  /** Higher = more senior; members manage only roles below their highest (07). */
  position: z.number().int(),
  permissions: PermissionBitsSchema,
  createdAt: z.number().int(),
});
export type Role = z.infer<typeof RoleSchema>;

const RoleFields = z.object({
  name: z.string().trim().min(1).max(50),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .nullable(),
  position: z.number().int().min(0).max(1_000_000),
  permissions: PermissionBitsSchema,
});

export const MemberSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  isOwner: z.boolean(),
  roleIds: z.array(z.string()),
  createdAt: z.number().int(),
});
export type Member = z.infer<typeof MemberSchema>;

export const InviteSchema = z.object({
  id: z.string(),
  roleIds: z.array(z.string()),
  createdByUserId: z.string(),
  createdAt: z.number().int(),
  expiresAt: z.number().int(),
});
export type Invite = z.infer<typeof InviteSchema>;

export const DeviceSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  platform: z.string(),
  createdAt: z.number().int(),
  lastSeenAt: z.number().int().nullable(),
  /** True for the device making the request. */
  current: z.boolean(),
});

export const AuditEventSchema = z.object({
  id: z.string(),
  actorUserId: z.string().nullable(),
  actorDeviceId: z.string().nullable(),
  action: z.string(),
  target: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  at: z.number().int(),
});

const Removed = z.object({ id: z.string() });

export const rolesContract = {
  list: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "GET", path: "/roles" })
    .output(z.array(RoleSchema)),
  create: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_ROLES"], scope: "workspace" } })
    .route({ method: "POST", path: "/roles" })
    .input(RoleFields)
    .output(RoleSchema),
  update: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_ROLES"], scope: "workspace" } })
    .route({ method: "PATCH", path: "/roles/{id}" })
    .input(RoleFields.partial().extend({ id: Id }))
    .output(RoleSchema),
  delete: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_ROLES"], scope: "workspace" } })
    .route({ method: "DELETE", path: "/roles/{id}" })
    .input(z.object({ id: Id }))
    .output(Removed),
};

export const membersContract = {
  list: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "GET", path: "/members" })
    .output(z.array(MemberSchema)),
  setRoles: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_MEMBERS"], scope: "workspace" } })
    .route({ method: "PUT", path: "/members/{userId}/roles" })
    .input(z.object({ userId: Id, roleIds: z.array(Id).max(50) }))
    .output(MemberSchema),
  remove: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_MEMBERS"], scope: "workspace" } })
    .route({ method: "DELETE", path: "/members/{userId}" })
    .input(z.object({ userId: Id }))
    .output(Removed),
};

export const invitesContract = {
  /** The returned code is shown once; only its hash is stored. */
  create: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_MEMBERS"], scope: "workspace" } })
    .route({ method: "POST", path: "/invites" })
    .input(
      z.object({
        roleIds: z.array(Id).max(50),
        expiresInHours: z.number().int().min(1).max(720).default(72),
        /** Where members should connect (host:port), e.g. a Tailscale name; default: this computer. */
        address: z.string().trim().min(1).max(300).optional(),
      }),
    )
    .output(
      InviteSchema.extend({
        code: z.string(),
        /** A `selfhost://join` link for the desktop app and CLI; null without remote access. */
        link: z.string().nullable(),
        /** Clickable HTTPS invite link on the `join` subdomain (or quick tunnel); null without a tunnel. */
        webLink: z.string().nullable(),
        /** Whether this invite reaches the engine over the internet (`tunnel`) or direct LAN/TLS (`direct`). */
        transport: z.enum(["tunnel", "direct"]).nullable(),
      }),
    ),
  list: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_MEMBERS"], scope: "workspace" } })
    .route({ method: "GET", path: "/invites" })
    .output(z.array(InviteSchema)),
  revoke: base
    .meta({ access: { kind: "permission", permissions: ["MANAGE_MEMBERS"], scope: "workspace" } })
    .route({ method: "DELETE", path: "/invites/{id}" })
    .input(z.object({ id: Id }))
    .output(Removed),
  /** Join the workspace: creates the member's account and pairs their device (ADR-0008). */
  redeem: base
    .meta({ access: { kind: "public", guessable: true } })
    .route({ method: "POST", path: "/invites/redeem" })
    .input(
      z.object({
        code: InviteCodeSchema,
        displayName: z.string().trim().min(1).max(100),
        device: DeviceInfoSchema,
      }),
    )
    .output(SessionOutputSchema),
};

export const devicesContract = {
  /** Your own paired devices; with MANAGE_MEMBERS, `all: true` lists everyone's. */
  list: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "GET", path: "/devices" })
    .input(z.object({ all: QueryBoolean.default(false) }))
    .output(z.array(DeviceSchema)),
  /** Revoke one of your devices, or (with MANAGE_MEMBERS) a lower-ranked member's. */
  revoke: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "DELETE", path: "/devices/{id}" })
    .input(z.object({ id: Id }))
    .output(Removed),
};

export const auditContract = {
  list: base
    .meta({ access: { kind: "permission", permissions: ["VIEW_AUDIT_LOG"], scope: "workspace" } })
    .route({ method: "GET", path: "/audit" })
    .input(
      z.object({
        limit: z.coerce.number().int().min(1).max(200).default(50),
        /** Id of the last event of the previous page. */
        before: Id.optional(),
      }),
    )
    .output(z.array(AuditEventSchema)),
};
