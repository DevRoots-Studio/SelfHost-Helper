import { generateToken, hashSecret } from "./secrets.js";

/** Who is calling (resolved from an access token). */
export interface Principal {
  workspaceId: string;
  userId: string;
  deviceId: string;
}

export const ACCESS_TOKEN_TTL_MS = 10 * 60 * 1000;

/**
 * Short-lived access tokens (ADR-0008), kept in memory only: revocation is instant, and a daemon
 * restart simply makes clients refresh. Only hashes are held.
 */
export class AccessTokens {
  readonly #tokens = new Map<string, Principal & { expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(principal: Principal): { token: string; expiresAt: number } {
    this.#sweep();
    const token = generateToken("access");
    const expiresAt = this.now() + ACCESS_TOKEN_TTL_MS;
    this.#tokens.set(hashSecret(token), { ...principal, expiresAt });
    return { token, expiresAt };
  }

  verify(token: string): Principal | undefined {
    const hash = hashSecret(token);
    const entry = this.#tokens.get(hash);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.#tokens.delete(hash);
      return undefined;
    }
    const { expiresAt: _expiresAt, ...principal } = entry;
    return principal;
  }

  /** Drop every access token of a device (revocation, refresh-token reuse). */
  revokeDevice(deviceId: string): void {
    for (const [hash, entry] of this.#tokens)
      if (entry.deviceId === deviceId) this.#tokens.delete(hash);
  }

  /** Drop every access token of a user (member removal). */
  revokeUser(userId: string): void {
    for (const [hash, entry] of this.#tokens) {
      if (entry.userId === userId) this.#tokens.delete(hash);
    }
  }

  get size(): number {
    return this.#tokens.size;
  }

  #sweep(): void {
    const now = this.now();
    for (const [hash, entry] of this.#tokens) if (entry.expiresAt <= now) this.#tokens.delete(hash);
  }
}
