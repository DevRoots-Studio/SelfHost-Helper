import type { CaddyLogEntry, CaddyState } from "./caddy-process.js";

export type DomainState = "waiting" | "secure" | "error" | "off";

/** A domain's state from Caddy's state and its log: certificate obtained, or the last error. */
export function domainStatus(
  hostname: string,
  caddy: { state: CaddyState; error: string | null },
  log: readonly CaddyLogEntry[],
): { state: DomainState; message: string | null } {
  if (caddy.state === "failed") return { state: "error", message: caddy.error };
  if (caddy.state !== "running") return { state: "waiting", message: "Starting Caddy…" };
  for (let i = log.length - 1; i >= 0; i--) {
    const e = log[i]!;
    const about =
      e.identifier === hostname ||
      (e.msg ?? "").includes(hostname) ||
      (e.error ?? "").includes(hostname);
    if (!about) continue;
    if (
      /certificate obtained successfully|certificate is valid|skipping certificate/i.test(
        e.msg ?? "",
      )
    ) {
      return { state: "secure", message: null };
    }
    if (e.level === "error") return { state: "error", message: plain(e.error ?? e.msg ?? "") };
  }
  return { state: "waiting", message: "Getting a certificate…" };
}

/** The usual certificate problems, said plainly. */
function plain(error: string): string {
  if (/NXDOMAIN|no such host|DNS problem/i.test(error)) {
    return "The domain doesn't point anywhere yet. Add an A (or AAAA) record for it with this computer's public address.";
  }
  if (/connection refused|timeout|Timeout during connect|unauthorized/i.test(error)) {
    return "The certificate authority couldn't reach this computer. Check the domain points here and that ports 80 and 443 reach it (router port forwarding).";
  }
  return error;
}
