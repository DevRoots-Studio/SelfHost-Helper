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

## Implementation notes (2026-11-28)

- **Pin the key, not the certificate.** The daemon's self-signed certificate (`<dataDir>/tls/`, ECDSA P-256, ~2 years)
  is renewed with the same key 30 days before it expires, and clients pin `SHA256:` + base64 of the public key (SPKI).
  Renewal therefore never breaks paired clients, so pre-publishing the next fingerprint isn't needed.
- **One API, two doors.** The remote listener terminates TLS and hands decrypted connections to the same HTTP server
  as the pipe. Each request's transport is decided per connection: anything that came through TLS is `network`, so
  `local` procedures (e.g. the setup code) are never reachable remotely.
- **Turning it on.** `remoteAccess.update` (owner only) starts, moves or stops the listener immediately and stores the
  choice in the workspace settings; `SELFHOST_REMOTE_LISTEN=host:port` forces it on for headless servers. Port
  conflicts are reported in plain words instead of failing startup.
- **Clients.** `createRemoteDaemonClient(url, fingerprint)` in `@selfhost/client-sdk/node` checks the key before the
  socket is handed to HTTP, so nothing (not even a token) is sent to a server with another key.
- **Invite links.** With remote access on, `invites.create` returns
  `selfhost://join?code=…&address=host:port&fingerprint=SHA256:…`; the joining client pins from the link, so even the
  first connection is verified. ACME certificates for domains are still to do.
