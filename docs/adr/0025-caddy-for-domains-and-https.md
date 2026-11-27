# ADR-0025: Caddy for custom domains and HTTPS of user apps

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Users want their apps reachable at `app.example.com` over HTTPS, not only through tunnels. Certificate issuance and
renewal (ACME), HTTP→HTTPS redirects and reverse proxying are hard to build well and easy to get wrong.

## Decision

- The **domains** provider uses **Caddy** as a **managed tool** (ADR-0015): downloaded from official releases into
  `<dataDir>/tools`, checksum-verified, run and supervised by the daemon.
- The daemon drives Caddy exclusively through its **admin API** (JSON config, bound to localhost/pipe only) — no
  hand-edited Caddyfiles. Each `Exposure(type=domain)` becomes a route; Caddy obtains and renews certificates
  automatically.
- Static services (detector `static`) are served by Caddy's file server directly.
- When Docker/K8s drivers are used, Caddy still runs on the host (native) and proxies to published ports; K8s may
  alternatively use the cluster's Ingress controller.
- Tunnels (Cloudflare, Tailscale) remain available and are the default for machines without a public IP.

## Consequences

- Automatic HTTPS for non-developers with one field: the domain name (plus DNS guidance shown in the UI).
- Binding ports 80/443 may need elevation or OS capabilities on Linux/macOS; the UI detects this and explains the fix
  (system-service mode, `setcap`, or alternative ports behind a router).
- Caddy becomes a supervised dependency with its own health checks.

## Alternatives considered

- **Built-in Node reverse proxy + ACME library** — more code to own, weaker in edge cases.
- **Traefik** — strong for containers, heavier configuration model for a native-first tool.
- **Tunnels only** — not enough for users with servers and domains.
