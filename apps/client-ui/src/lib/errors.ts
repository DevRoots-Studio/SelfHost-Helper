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
      return "Some of the details aren't valid. Check them and try again.";
    default:
      return message ?? "Something went wrong.";
  }
}
