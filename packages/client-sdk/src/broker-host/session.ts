import type { SessionOutput } from "@selfhost/contracts";
import type { DaemonClient } from "../daemon/client.js";

/** Refresh this long before the access token expires, to absorb clock skew and latency. */
const EARLY_REFRESH_MS = 60_000;

export interface SessionDeps {
  /** A client on this daemon's transport, sending `accessToken` if given. */
  createClient(accessToken?: string): DaemonClient;
  /**
   * Persist the rotated refresh token (ADR-0008). Awaited before the new pair is used: using it
   * retires the old token on the engine.
   */
  onRotate(refreshToken: string): void | Promise<void>;
  now?: () => number;
}

const errorCode = (error: unknown): string | undefined =>
  (error as { code?: unknown } | undefined)?.code as string | undefined;

/** The daemon rejected this device: pair again. Distinct from network failures. */
export class SessionRevokedError extends Error {
  readonly code = "UNAUTHORIZED";
  constructor(cause: unknown) {
    super("This device is no longer signed in to the daemon", { cause });
  }
}

/**
 * Tokens for one daemon connection (04-client). Refreshes are single-flight: the daemon treats a
 * reused refresh token as theft and revokes the device, so two must never race.
 */
export class DaemonSession {
  #access: { token: string; expiresAt: number } | undefined;
  #refreshing: Promise<string> | undefined;
  readonly #now: () => number;

  constructor(
    private refreshToken: string,
    private readonly deps: SessionDeps,
  ) {
    this.#now = deps.now ?? Date.now;
  }

  /** Use the tokens of a session just created by pairing. */
  seed(session: SessionOutput): void {
    this.refreshToken = session.refreshToken;
    this.#access = { token: session.accessToken, expiresAt: session.accessTokenExpiresAt };
  }

  async accessToken(): Promise<string> {
    if (this.#access && this.#access.expiresAt - EARLY_REFRESH_MS > this.#now()) {
      return this.#access.token;
    }
    return this.#refresh();
  }

  /** Run a daemon procedure with a valid access token; retries once if the token went stale. */
  async call<T>(invoke: (client: DaemonClient) => Promise<T>): Promise<T> {
    const token = await this.accessToken();
    try {
      return await invoke(this.deps.createClient(token));
    } catch (error) {
      // Access tokens live in daemon memory, so a daemon restart invalidates them early.
      if (errorCode(error) !== "UNAUTHORIZED") throw error;
      if (this.#access?.token === token) this.#access = undefined;
      return await invoke(this.deps.createClient(await this.accessToken()));
    }
  }

  #refresh(): Promise<string> {
    if (!this.#refreshing) {
      const pending = this.#rotate();
      this.#refreshing = pending;
      // Cleared only after it is stored, so concurrent callers always share one request.
      pending.then(
        () => this.#clear(pending),
        () => this.#clear(pending),
      );
    }
    return this.#refreshing;
  }

  #clear(pending: Promise<string>): void {
    if (this.#refreshing === pending) this.#refreshing = undefined;
  }

  async #rotate(): Promise<string> {
    try {
      const session = await this.deps
        .createClient()
        .auth.refresh({ refreshToken: this.refreshToken });
      this.refreshToken = session.refreshToken;
      await this.deps.onRotate(session.refreshToken);
      this.#access = { token: session.accessToken, expiresAt: session.accessTokenExpiresAt };
      return session.accessToken;
    } catch (error) {
      if (errorCode(error) === "UNAUTHORIZED") throw new SessionRevokedError(error);
      throw error;
    }
  }
}
