# 05 — API & transport

## Contracts

- Defined once in `packages/contracts` using oRPC's contract-first API + Zod (ADR-0006).
- Grouped by router: `system`, `auth`, `members`, `roles`, `devices`, `audit`, `projects`, `categories`, `services`,
  `deployments`, `detection`, `env`, `runtimes`, `toolchain`, `files`, `search`, `git`, `github`, `network`, `logs`,
  `metrics`, `health`, `backups`, `schedules`, `notifications`, `importer`, `updates`, `telemetry`, `ui-state`.
- Every procedure's metadata includes `permission` (one or more bits, or `public` for the handful of pre-auth calls) and
  `scope` (`workspace` or `project` — project scope means overrides apply). Missing metadata fails CI.
- An **OpenAPI document** is generated from the contracts for documentation and for scripting (CLI, power users).

## Transports

| Path | Local (pipe/socket) | Remote |
|---|---|---|
| Request/response | HTTP/1.1 over pipe | HTTPS (TLS 1.3), pinned |
| Streams | WebSocket over pipe | WSS, pinned |

The same Fastify server is bound to both listeners; only the listeners differ.

## Streams

One multiplexed WebSocket per client connection carries subscriptions:

- `events` — domain events (status changes, deployment progress, job progress), filtered per subscriber permission.
- `logs` — tail a service's logs (with backfill from a cursor).
- `metrics` — live samples for selected services.
- `terminal` — PTY sessions (bidirectional).
- `lsp` — language server sessions (bidirectional JSON-RPC).
- `files` — watcher events for open project trees.

Each subscription is authorized at open time **and** re-checked when the principal's permissions change (role edit,
revoke) — the gateway closes streams that are no longer allowed.

Backpressure: the gateway batches high-volume streams (logs) by time/size (v0's 100 ms / 50-line batching generalized)
and drops to "sampled" mode with a marker if a slow client falls behind, instead of buffering unbounded.

## Errors

Typed error codes in `contracts` (`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `CAPABILITY_MISSING`,
`VALIDATION`, `RATE_LIMITED`, `INCOMPATIBLE_CLIENT`, …). `CAPABILITY_MISSING` carries the capability id and its fix
actions so the UI can render a fix button.

## Versioning & compatibility

- `apiVersion` = contracts package major.minor.
- Additive changes (new procedures, optional fields, new enum values the client tolerates) bump minor.
- Breaking changes bump major; the daemon serves **current and previous major** during a deprecation window.
- Handshake (`system.hello`) returns `{ daemonVersion, apiVersion, supportedApiRange, capabilities, workspace }`.
- Clients must ignore unknown fields, unknown permission bits and unknown event types.

## Rate limiting & limits

Per-device and per-IP limits on auth endpoints; global request size limits; file upload/download streamed with size
caps; per-connection subscription caps.
