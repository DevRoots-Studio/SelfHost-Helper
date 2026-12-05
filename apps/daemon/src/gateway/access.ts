import { ORPCError } from "@orpc/server";
import { hasAll, permissionsOf, type Access, type ProcedureMeta } from "@selfhost/contracts";
import type { Principal } from "../modules/auth/access-tokens.js";
import type { AttemptLimiter } from "./attempt-limiter.js";

/** How the request reached the daemon. Only the per-user pipe/socket counts as local (ADR-0010). */
export type Transport = "local" | "network";

/** The authenticated caller handed to handlers. */
export interface Caller extends Principal {
  isOwner: boolean;
  permissions: bigint;
}

/** Context every procedure receives (see the ORPCGlobalContext augmentation in context.ts). */
export interface GatewayContext {
  transport: Transport;
  authorization: string | undefined;
  /** The peer's address for network calls (from the socket, never from a header). */
  address?: string;
  /** Set by the access gate for `authenticated` and `permission` procedures. */
  caller?: Caller;
}

export interface Authenticator {
  authenticate(accessToken: string): Principal | undefined;
  permissionsOf(principal: Principal): Promise<{ isOwner: boolean; permissions: bigint }>;
}

const BEARER = /^Bearer\s+(\S+)$/i;

/**
 * Decide whether a call may proceed (ADR-0009). Deny by default: a procedure without an access
 * rule never runs (contract.test.ts also forbids that at build time).
 */
export async function authorize(
  access: Access | undefined,
  ctx: Pick<GatewayContext, "transport" | "authorization">,
  auth: Authenticator,
): Promise<Caller | undefined> {
  if (!access) throw new ORPCError("FORBIDDEN", { message: "Procedure has no access rule" });

  switch (access.kind) {
    case "public":
      return undefined;
    case "local":
      if (ctx.transport !== "local") {
        throw new ORPCError("FORBIDDEN", { message: "Only available on this machine" });
      }
      return undefined;
    case "authenticated":
    case "permission": {
      const token = ctx.authorization?.match(BEARER)?.[1];
      // Read-only facts for this computer's own user, e.g. the CLI (see Access in contracts).
      if (
        access.kind === "permission" &&
        access.allowLocal &&
        !token &&
        ctx.transport === "local"
      ) {
        return undefined;
      }
      const principal = token ? auth.authenticate(token) : undefined;
      if (!principal) throw new ORPCError("UNAUTHORIZED", { message: "Sign in required" });
      const { isOwner, permissions } = await auth.permissionsOf(principal);
      // Project-scoped overrides apply once projects exist; until then the workspace base decides.
      if (
        access.kind === "permission" &&
        !hasAll(permissions, permissionsOf(...access.permissions))
      ) {
        throw new ORPCError("FORBIDDEN", { message: "Missing permission" });
      }
      return { ...principal, isOwner, permissions };
    }
  }
}

/** Failures that mean a wrong or malformed code, as opposed to e.g. a database error. */
const WRONG_CODE = new Set(["UNAUTHORIZED", "BAD_REQUEST"]);

/**
 * oRPC interceptor applying `authorize` to every procedure before its handler runs. Network
 * callers that keep getting a `guessable` procedure wrong are turned away for a while.
 */
export function accessGate(auth: Authenticator, limiter?: AttemptLimiter) {
  return async <
    O extends { context: GatewayContext; procedure: { "~orpc": { meta: ProcedureMeta } } },
    R,
  >(
    options: Omit<O, "next"> & { next(options?: O): R },
  ): Promise<Awaited<R>> => {
    const { next, ...rest } = options;
    const access = rest.procedure["~orpc"].meta.access;
    const address =
      limiter &&
      access?.kind === "public" &&
      access.guessable &&
      rest.context.transport === "network"
        ? rest.context.address
        : undefined;
    if (address) {
      const wait = limiter!.retryAfter(address);
      if (wait !== undefined) {
        throw new ORPCError("TOO_MANY_REQUESTS", {
          message: `Too many wrong codes from this address. Try again in ${Math.ceil(wait / 60)} min.`,
          data: { retryAfterSeconds: wait },
        });
      }
    }
    const caller = await authorize(access, rest.context, auth);
    try {
      return await next({ ...rest, context: { ...rest.context, caller } } as unknown as O);
    } catch (error) {
      if (address && error instanceof ORPCError && WRONG_CODE.has(error.code)) {
        limiter!.fail(address);
      }
      throw error;
    }
  };
}
