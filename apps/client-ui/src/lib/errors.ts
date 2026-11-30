/** A message fit to show a non-developer (ADR-0021: plain language, no stack traces). */
export function errorMessage(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : undefined;
  switch (code) {
    case "UNAUTHORIZED":
      return message ?? "This device is no longer signed in. Pair it again.";
    case "FORBIDDEN":
      return message ?? "You don't have permission to do that.";
    case "SERVICE_UNAVAILABLE":
      return "The daemon isn't running or can't be reached.";
    case "BAD_REQUEST":
      // The daemon's own BAD_REQUESTs explain themselves ("Your local changes to server.js
      // would be overwritten…"); only oRPC's schema check needs the generic wording.
      return message && !/validation failed/i.test(message)
        ? message
        : "Some of the details aren't valid. Check them and try again.";
    default:
      return message ?? "Something went wrong.";
  }
}
