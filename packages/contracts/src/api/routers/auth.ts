import { z } from "zod";
import { base } from "../meta.js";

/** Setup codes look like `ABCD-EFGH-JKMN` (Crockford base32, no ambiguous letters). */
export const SetupCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/,
    "Invalid setup code",
  );

export const DeviceInfoSchema = z.object({
  name: z.string().trim().min(1).max(100),
  platform: z.string().trim().min(1).max(40),
});

export const SessionOutputSchema = z.object({
  workspaceId: z.string(),
  userId: z.string(),
  deviceId: z.string(),
  accessToken: z.string(),
  accessTokenExpiresAt: z.number().int(),
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.number().int(),
});
export type SessionOutput = z.infer<typeof SessionOutputSchema>;

export const WhoAmIOutputSchema = z.object({
  workspaceId: z.string(),
  userId: z.string(),
  deviceId: z.string(),
  displayName: z.string(),
  /** The workspace's name (the engine computer's name unless changed); members only. */
  workspaceName: z.string(),
  isOwner: z.boolean(),
  /** Effective workspace permissions as a decimal bitfield string (ADR-0009). */
  permissions: z.string(),
});
export type WhoAmIOutput = z.infer<typeof WhoAmIOutputSchema>;

export const authContract = {
  /** Whether an owner exists, and — only over the local pipe — the one-time setup code (ADR-0008). */
  setupStatus: base
    .meta({ access: { kind: "local" } })
    .route({ method: "GET", path: "/auth/setup" })
    .output(z.object({ ownerClaimed: z.boolean(), setupCode: z.string().nullable() })),

  /** Redeem the owner setup code: creates the owner and pairs this device. */
  redeemSetup: base
    .meta({ access: { kind: "public", guessable: true } })
    .route({ method: "POST", path: "/auth/setup/redeem" })
    .input(
      z.object({
        code: SetupCodeSchema,
        displayName: z.string().trim().min(1).max(100),
        device: DeviceInfoSchema,
      }),
    )
    .output(SessionOutputSchema),

  /**
   * Sign the owner back in on the engine's own computer, over the local pipe only (ADR-0039): for
   * when the app lost its saved token (keychain reset, no keychain). The owner's device of that id
   * gets a fresh token; a revoked one is refused. Without an id, a new owner device is paired.
   */
  signInLocally: base
    .meta({ access: { kind: "local" } })
    .route({ method: "POST", path: "/auth/local-sign-in" })
    .input(z.object({ deviceId: z.string().min(1).max(64).optional(), device: DeviceInfoSchema }))
    .output(SessionOutputSchema),

  /** Exchange a refresh token for a new access token; the refresh token rotates (ADR-0008). */
  refresh: base
    .meta({ access: { kind: "public" } })
    .route({ method: "POST", path: "/auth/refresh" })
    .input(z.object({ refreshToken: z.string().min(1) }))
    .output(SessionOutputSchema),

  whoami: base
    .meta({ access: { kind: "authenticated" } })
    .route({ method: "GET", path: "/auth/me" })
    .output(WhoAmIOutputSchema),
};
