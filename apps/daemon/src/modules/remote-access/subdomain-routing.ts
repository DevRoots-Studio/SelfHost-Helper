import { classifySubdomainHost, type ResolvedSubdomains } from "@selfhost/contracts";
import type { Transport } from "../../gateway/access.js";

export type SubdomainRouteDecision =
  { allow: true } | { allow: false; status: number; message: string };

/**
 * Enforces purpose-built subdomain boundaries on network requests (ADR-0060).
 *
 * - `hooks.<domain>` accepts only `/hooks/*` (Git webhooks).
 * - `join.<domain>` serves only `GET /` and `GET /join` (invite handoff pages).
 * - `status.<domain>` serves only `GET /` and `GET /health` (uptime checks).
 * - `api.<domain>` serves the oRPC control-plane API and SSE streams, excluding `/hooks/*` and `/join`.
 * - Quick tunnels, direct LAN/Tailscale hosts, and local pipe traffic are unrestricted.
 */
export function checkSubdomainRoute(input: {
  transport: Transport;
  host: string | undefined;
  method: string;
  url: string;
  subdomains: ResolvedSubdomains | null;
}): SubdomainRouteDecision {
  if (input.transport !== "network" || !input.subdomains) return { allow: true };

  const role = classifySubdomainHost(input.host, input.subdomains);
  if (role === "unknown") return { allow: true };

  const rawPathname = input.url.split("?")[0] ?? "/";
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(rawPathname);
  } catch {
    return { allow: false, status: 400, message: "Malformed request path." };
  }
  const pathname = decodedPathname.replace(/\/+/g, "/").replace(/\/+$/, "") || "/";
  const method = input.method.toUpperCase();
  const isRead = method === "GET" || method === "HEAD";

  switch (role) {
    case "hooks":
      if (pathname.startsWith("/hooks/")) return { allow: true };
      return { allow: false, status: 404, message: "This subdomain only accepts Git webhooks." };

    case "join":
      if (isRead && (pathname === "/" || pathname === "/join")) return { allow: true };
      return {
        allow: false,
        status: 404,
        message: "This subdomain only serves workspace invitations.",
      };

    case "status":
      if (isRead && (pathname === "/" || pathname === "/health")) return { allow: true };
      return { allow: false, status: 404, message: "This subdomain only serves engine status." };

    case "api":
      if (pathname === "/hooks" || pathname.startsWith("/hooks/")) {
        return {
          allow: false,
          status: 404,
          message: `Send webhooks to ${input.subdomains.hooks} instead of the API subdomain.`,
        };
      }
      if (pathname === "/join") {
        return {
          allow: false,
          status: 404,
          message: `Open invites on ${input.subdomains.join} instead of the API subdomain.`,
        };
      }
      return { allow: true };
  }
}
