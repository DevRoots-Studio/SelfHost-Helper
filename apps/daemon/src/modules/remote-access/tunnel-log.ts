/** What a line of cloudflared's output says about one of its connections to Cloudflare. */
export type EdgeSignal = { kind: "up" | "down"; index: string };

const INDEX = /\bconnIndex=(\d+)/;
const UP = /Registered tunnel connection|Connection [0-9a-f-]+ registered/;
const DOWN =
  /Unregistered tunnel connection|Connection terminated|Lost connection with the edge|Serve tunnel error|Register tunnel error|Retrying connection in up to/;

/**
 * cloudflared keeps running, and retrying, when it loses Cloudflare, so its process being alive
 * says nothing about being reachable. Its log lines do: each of its (up to four) connections says
 * when it comes up and goes down.
 */
export function edgeSignal(line: string): EdgeSignal | undefined {
  // "Unregistered" contains "registered": look for the bad news first.
  const kind = DOWN.test(line) ? "down" : UP.test(line) ? "up" : undefined;
  return kind && { kind, index: INDEX.exec(line)?.[1] ?? "0" };
}

/** cloudflared refused the token itself: trying again can't help until it's replaced. */
export function isRejectedToken(line: string): boolean {
  return /Provided Tunnel token is not valid|Unauthorized: (Invalid tunnel secret|Tunnel not found)/i.test(
    line,
  );
}
