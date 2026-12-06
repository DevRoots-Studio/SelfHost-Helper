# ADR-0052: Caddy runs from a config file the engine writes, with its admin API off

- **Status:** Accepted (refines ADR-0025)
- **Date:** 2026-12-06
- **Deciders:** Dead Signal

## Context

ADR-0025 chose Caddy for apps' domains and said the engine drives it "exclusively through its
admin API (JSON config, bound to localhost/pipe only)". Building it showed two problems:

- On Windows, Node can't reach Caddy's admin API over a Unix socket, so it would have to listen
  on a local TCP port, where **any account on the computer** could reconfigure the proxy (point a
  domain elsewhere, read routes). Caddy's admin API has no authentication of its own.
- Two ways to drive Caddy (socket on Unix, something else on Windows) is twice the code to test.

Domains change rarely (someone adds or removes one), so a live, zero-downtime reload isn't needed.

## Decision

- The engine generates Caddy's **whole JSON configuration** from its database (one HTTPS server, a
  route per domain to its app on `127.0.0.1:<port>`, automatic certificates, an optional email
  for the certificate authority) and writes it to `<dataDir>/caddy/caddy.json` (owner-only).
- **The admin API is off** (`"admin": { "disabled": true }`). Nothing listens for control
  commands. When domains or the ports change, the engine **restarts Caddy** with the new file.
  Certificates are kept in `<dataDir>/caddy/data`, so a restart doesn't request them again.
- Caddy runs as a child of the engine, like `cloudflared` for tunnels, started at engine startup
  when there are domains, stopped when there are none, retried a few times when it crashes. A
  port it isn't allowed to use (80/443 without privileges on Linux) or one that's taken is
  reported with the fix, not retried.
- A domain's state (getting a certificate, secure, or the error, said plainly for DNS and
  reachability problems) comes from Caddy's JSON log.
- Caddy 2.11.9, downloaded from its releases and checked against **SHA-512 digests pinned in the
  code**, like ripgrep.

## Consequences

- Adding or removing a domain drops open connections to other domains for a moment.
- No control surface for other accounts on the computer.
- Domains are unavailable while the engine itself restarts (Caddy is its child); running Caddy
  under the supervisor, like apps, is a possible later change.
