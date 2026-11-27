# ADR-0020: Remote access via Cloudflare Tunnel / Tailscale; relay deferred

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Daemons on home PCs are usually behind NAT with no public IP. A relay service would solve this but requires us to host
infrastructure (ADR-0004).

## Decision

For V1, reaching a daemon that has no public address is done with:

- **Cloudflare Tunnel** — the daemon can expose *its own API* through a named tunnel (in addition to exposing user apps,
  which v0 already does).
- **Tailscale** — the daemon can bind to its tailnet address; the client connects over the tailnet.
- **Direct** — public IP / port-forward / VPS, with TLS (ADR-0010).

The connection abstraction in the client is transport-agnostic so a **relay** can be added later as another transport.

## Consequences

- No infrastructure cost for us.
- Users must have a Cloudflare or Tailscale account for home-to-remote access; the toolchain module detects both and the
  UI guides setup.
