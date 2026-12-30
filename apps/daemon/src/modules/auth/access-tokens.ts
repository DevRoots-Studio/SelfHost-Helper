import { generateToken, hashSecret } from "./secrets.js";

/** Who is calling (resolved from an access token). */
export interface Principal {
  workspaceId: string;
  userId: string;
  deviceId: string;
}

export const ACCESS_TOKEN_TTL_MS = 10 * 60 * 1000;

export interface IssueOptions {
  /** The refresh token handed out together with this access token. */
  refreshTokenId?: string;
  /** Called once, the first time the token is used: the client did receive it. */
  onFirstUse?: () => void;
}

interface Entry extends IssueOptions {
  principal: Principal;
  expiresAt: number;
}

/**
 * Short-lived access tokens (ADR-0008), kept in memory only: revocation is instant, and a daemon
 * restart simply makes clients refresh. Only hashes are held.
 */
export class AccessTokens {
  readonly #tokens = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(principal: Principal, options: IssueOptions = {}): { token: string; expiresAt: number } {
    this.#sweep();
    const token = generateToken("access");
    const expiresAt = this.now() + ACCESS_TOKEN_TTL_MS;
    this.#tokens.set(hashSecret(token), { ...options, principal, expiresAt });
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
    const { onFirstUse } = entry;
    if (onFirstUse) {
      delete entry.onFirstUse;
      onFirstUse();
    }
    return { ...entry.principal };
  }

  /** Drop the access tokens handed out with these refresh tokens. */
  revokeIssuedWith(refreshTokenIds: readonly string[]): void {
    if (refreshTokenIds.length === 0) return;
    for (const [hash, entry] of this.#tokens) {
      if (entry.refreshTokenId && refreshTokenIds.includes(entry.refreshTokenId))
        this.#tokens.delete(hash);
    }
  }

  /** Drop every access token of a device (revocation, refresh-token reuse). */
  revokeDevice(deviceId: string): void {
    for (const [hash, entry] of this.#tokens)
      if (entry.principal.deviceId === deviceId) this.#tokens.delete(hash);
  }

  /** Drop every access token of a user (member removal). */
  revokeUser(userId: string): void {
    for (const [hash, entry] of this.#tokens) {
      if (entry.principal.userId === userId) this.#tokens.delete(hash);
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
