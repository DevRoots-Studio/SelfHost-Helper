import { ORPCError } from "@orpc/server";
import type { Caller, GatewayContext } from "./access.js";

declare module "@orpc/nest" {
  // Every procedure handler receives the gateway context (set per request in app.module.ts).
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ORPCGlobalContext extends GatewayContext {}
}

/** The caller of an `authenticated`/`permission` procedure; the access gate guarantees it is set. */
export function requireCaller(context: GatewayContext): Caller {
  if (!context.caller) throw new ORPCError("UNAUTHORIZED", { message: "Sign in required" });
  return context.caller;
}
