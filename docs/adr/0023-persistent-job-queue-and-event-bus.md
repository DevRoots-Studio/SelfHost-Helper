# ADR-0023: In-process event bus + database-backed job queue (no Redis)

- **Status:** Proposed
- **Date:** 2026-11-27

## Context

The daemon must decouple subsystems (v0 pushed directly to the window), stream events to clients, and run long tasks
(clone, install, build, runtime downloads) that survive restarts. It must run on a laptop with zero external services.

## Decision

- **Event bus:** typed, in-process domain events (`project.created`, `service.status_changed`, …) defined in
  `packages/contracts`. Subscribers: other modules, the audit log, and the client stream gateway (which filters each
  event by the subscriber's permissions before sending).
- **Job queue:** jobs persisted in the database (`jobs` table: type, payload, state, attempts, progress, lease). A worker
  pool in the daemon leases jobs; jobs report progress as events; interrupted jobs are resumed or failed cleanly on
  startup. Concurrency limits per job type and per project.
- **No Redis / message broker** dependency in V1.

## Consequences

- Works identically on SQLite and Postgres.
- Not designed for multi-daemon distribution — acceptable since workspace = daemon (ADR-0004).
