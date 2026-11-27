import { createHash, randomBytes, randomInt } from "node:crypto";

/** Crockford base32: no I, L, O, U, so codes survive being read aloud or retyped. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Human-friendly one-time code for setup and invites, `XXXX-XXXX-XXXX` (60 bits, ADR-0008). */
export function generateShortCode(): string {
  const chars = Array.from({ length: 12 }, () => CROCKFORD[randomInt(CROCKFORD.length)]);
  return [0, 4, 8].map((i) => chars.slice(i, i + 4).join("")).join("-");
}

/**
 * Opaque bearer secret (256 bits). The prefix makes leaked tokens recognisable
 * (e.g. by secret scanners): `sha_` access tokens, `shr_` refresh tokens.
 */
export function generateToken(kind: "access" | "refresh"): string {
  return `${kind === "access" ? "sha" : "shr"}_${randomBytes(32).toString("base64url")}`;
}

/**
 * Hash for storing high-entropy secrets. A fast hash is appropriate here: every secret is
 * random with ≥ 60 bits of entropy, so there is nothing to brute-force from the hash.
 */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}
