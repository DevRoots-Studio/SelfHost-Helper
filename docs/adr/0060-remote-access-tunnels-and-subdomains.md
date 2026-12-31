# ADR-0060: Remote access over Cloudflare tunnels, purpose-built subdomains, and web invite links

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

Direct remote access (ADR-0010) binds an HTTPS listener with a self-signed certificate on `host:port` (for example `0.0.0.0:7443`) and generates `selfhost://join?code=…&address=host:port&fingerprint=SHA256:…` invite links. That works on a LAN, a VPS with a public IP, or Tailscale, but fails whenever the engine runs on a home or office machine behind NAT/CGNAT: invitees on other networks cannot reach `hostname:7443`.

In addition, exposing the engine through a single undifferentiated endpoint creates three operational problems:

1. **Unclickable invite links.** Messaging apps and email clients do not linkify custom `selfhost://` schemes, and recipients without the desktop app installed get an OS error instead of install/join instructions.
2. **Self-signed webhook friction.** Push-to-deploy webhooks (ADR-0034) required users to type an engine address manually and disable SSL verification in their Git host because of the self-signed certificate.
3. **Mixed trust surfaces.** Control-plane API traffic, unauthenticated Git webhooks, public uptime probes, and hosted user apps should not share the same hostname, cookie scope, or Cloudflare Access/WAF policy.

ADR-0020 already selected Cloudflare Tunnel as the NAT-traversal mechanism for the daemon itself.

## Decision

1. **Built-in engine tunnel in `RemoteAccessService`.**
   - The owner can expose the engine through Cloudflare Tunnel in two modes, managed by the same `cloudflared` helper used for app tunnels:
     - **Quick tunnel (`quick`)**: zero-config `*.trycloudflare.com` URL pointing at the daemon's local TLS listener over loopback with `--no-tls-verify`. All engine surfaces work on that single URL for instant off-network access.
     - **Named tunnel (`token`)**: runs with an encrypted `TUNNEL_TOKEN` (passed via environment, never argv) and a configured **base domain** (for example `shh.example.com`) that fans out into five purpose-specific subdomains.
   - When the tunnel is on and direct LAN access is off, the daemon binds `RemoteListener` on loopback (`127.0.0.1`) only. Every request arriving through `RemoteListener` is TLS-encrypted and therefore always classified as `network` transport — local-only procedures (`auth.setupStatus`, `auth.signInLocally`, `system.shutdown`) can never be reached through a tunnel.

2. **Purpose-built subdomains and host-based isolation.**
   A configured base domain resolves to five dedicated subdomains (with customizable, unique DNS-label prefixes):

   | Role | Default | Purpose & Reason | Daemon Isolation |
   | --- | --- | --- | --- |
   | `api` | `api.<domain>` | Desktop client & CLI control-plane API and SSE streams (`/events`). Isolated so owners can apply Cloudflare Access/WAF independently of webhooks and apps. | Serves oRPC API routes; rejects `/hooks/*` and `/join`. |
   | `join` | `join.<domain>` | Clickable HTTPS invite handoff pages (`https://join.<domain>/join?…`) that work in chat/email, trigger `selfhost://join?…`, show the `selfhost join` CLI command, and link to downloads. | Serves only `GET /` and `GET /join`; rejects API and webhooks. |
   | `hooks` | `hooks.<domain>` | Git push-to-deploy webhooks (`POST /hooks/<id>`) over CA-verified HTTPS so SSL verification stays on. | Serves only `POST /hooks/:id`; rejects API and invite routes. |
   | `status` | `status.<domain>` | Public non-sensitive reachability check (`GET /`, `GET /health`) for uptime monitors without exposing workspace data or API routes. | Serves only `GET /` and `GET /health`; rejects API and webhooks. |
   | `apps` | `*.apps.<domain>` | Dedicated subdomain namespace for hosted user apps (`<slug>.apps.<domain>`) so user apps never collide with or share cookies with engine subdomains. | Engine reserves `api`, `join`, `hooks`, and `status` against app domain conflicts. |

   Host isolation is enforced on network requests when a base domain is configured; quick tunnels and direct host/IP connections continue serving all routes on their single host.

3. **CA-verified HTTPS transport and updated invitation system.**
   - Behind Cloudflare Tunnel, TLS terminates at Cloudflare's edge with a publicly trusted CA certificate rather than the daemon's self-signed certificate. `@selfhost/client-sdk/node` therefore supports **CA-verified HTTPS** (`rejectUnauthorized: true`, TLS ≥ 1.2) whenever `fingerprint` is omitted, while keeping SPKI key pinning (`createPinnedAgent`) for direct self-signed connections.
   - `InviteLink` makes `fingerprint` optional (required for direct/LAN addresses; omitted for CA-verified HTTPS tunnel hostnames).
   - `parseInviteLink()` accepts both `selfhost://join?…` and clickable `https://<join-host>/join?…` URLs, so users can click or paste either format in the desktop app or CLI.
   - `invites.create` prefers the online engine tunnel when available and returns:
     - `link`: `selfhost://join?…`
     - `webLink`: clickable `https://join.<domain>/join?…` (or `https://<quick>.trycloudflare.com/join?…`) when a tunnel is online, else `null`
     - `transport`: `"tunnel"` (reachable from anywhere) or `"direct"` (LAN/direct only), or `null` when remote access is off.

4. **Staying reachable, and what the tunnel is trusted with** *(added 31 Dec 2026)*.
   - **Online means Cloudflare can reach the engine.** `cloudflared` keeps running without a connection, so the state follows its connections' own log lines, not the process.
   - **It never gives up.** The tunnel may be the only way in to a computer that was offline for an hour, so a stopped `cloudflared` is started again forever (2 s, doubling to a minute). Only a token Cloudflare refuses is final.
   - **New engine subdomains restart `cloudflared`**, a second after the change is answered: it reads the hosts it routes once, when it starts.
   - **Wrong codes and signatures are limited per visitor.** Through the tunnel every socket is `cloudflared`'s, so `CF-Connecting-IP` (set by Cloudflare over whatever the caller sent) says who it is, an IPv6 `/64` counting as one. It's only believed for requests from this computer to the tunnel's own hosts.
   - **The join page only vouches for this engine.** An invite's address is in its link, so a link to `join.<domain>` with another address gets "not for this workspace" instead of this workspace's name on someone else's invite.
   - **Settings change one at a time**, so two owners' changes don't undo each other.

## Consequences

- **Positive:**
  - Owners can share workspaces with teammates on any network in one click, with zero port forwarding and zero relay infrastructure.
  - Invite links are clickable in Discord, Slack, WhatsApp, and email, and guide new teammates to install or join via CLI.
  - Git webhooks use real CA-verified HTTPS automatically via `hooks.<domain>`, eliminating self-signed SSL warnings and manual host entry.
  - Control-plane API, webhooks, invites, uptime checks, and user apps have clean security boundaries.
- **Negative / costs:**
  - Named tunnels require configuring Cloudflare DNS / tunnel public hostnames (the UI and CLI provide copyable setup tables and ingress rules).
  - Quick tunnel URLs rotate whenever the quick tunnel restarts; named tunnels are recommended for permanent remote teammates and webhooks.
- **Follow-ups:**
  - Optional Cloudflare API token automation to create tunnel ingress rules and DNS CNAME records automatically.
