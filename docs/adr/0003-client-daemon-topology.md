# ADR-0003: Split into a client app and daemons

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Users want to host apps on their own PC **and** on servers (VPS, cloud, office machine), and control all of them from
one place. A UI embedded in the engine process (v0) can do neither remote control nor headless operation.

## Decision

The system is two separately installed and separately running programs:

- **Daemon** — the engine. Runs on any machine (desktop or server, all OSs), hosts many projects, owns all state, and
  exposes a secured API. Has no UI of its own.
- **Client** — an installed Electron desktop app. It is *only* a client: it holds a list of daemon connections, can be
  connected to **several daemons at the same time** (local and/or remote), and lets the user switch between them.

The client never performs privileged work on its own; everything goes through a daemon's API. The local machine's daemon
is just "a daemon that happens to be local".

## Consequences

- **Positive:** one code path for local and remote; servers need no GUI; daemon updates and client updates are decoupled;
  a future web or mobile client is possible without touching the daemon.
- **Negative:** two artifacts to build, version and keep compatible (see API versioning in
  [05-api-and-transport](../architecture/05-api-and-transport.md)); local use needs a running daemon (ADR-0014).

## Alternatives considered

- **Daemon serves its own web UI** — rejected: the client must manage *multiple* daemons and hold credentials securely
  (OS keychain, certificate pinning), which a per-daemon web page cannot do well.
- **Browser-hosted client** — rejected: mixed-content and private-network restrictions block `localhost`/self-signed
  daemons, and secrets would live in browser storage.
