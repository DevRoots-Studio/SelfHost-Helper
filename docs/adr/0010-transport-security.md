# ADR-0010: Transport: local pipes, remote TLS with certificate pinning

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The client talks to a local daemon and to remote daemons. The connection must be "secure and tight" even for users who
know nothing about certificates.

## Decision

- **Local:** the daemon listens on a **named pipe** (Windows) / **Unix domain socket** (macOS, Linux) protected by OS
  file permissions to the owning user. HTTP and WebSocket run over that socket. No TCP listener is opened unless remote
  access is enabled.
- **Remote:** HTTPS + WSS only; the daemon refuses plain HTTP on non-loopback interfaces.
  - With a domain: automatic ACME (Let's Encrypt) certificate.
  - Without: the daemon generates a self-signed certificate; the client **pins its fingerprint** at pairing time (like
    SSH host keys). A fingerprint change blocks the connection with a clear warning.
- **Behind Cloudflare Tunnel / Tailscale:** the daemon can bind to loopback or the tailnet interface only; transport TLS
  still applies end to end where the tunnel permits.
- Only the client's **main process** opens daemon connections (see [04-client](../architecture/04-client.md)); the
  renderer never sees tokens.
- Remote exposure is **off by default** and enabling it is an explicit, owner-only action with a checklist.

## Consequences

- Non-developers never see a certificate dialog in the normal path.
- Pinning means self-signed certificate rotation must be announced to paired clients in advance (the daemon pre-publishes
  the next fingerprint).
