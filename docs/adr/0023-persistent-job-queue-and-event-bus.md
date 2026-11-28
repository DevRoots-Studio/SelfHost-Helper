# ADR-0023: In-process event bus + database-backed job queue (no Redis)

- **Status:** Accepted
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

## Implementation notes (2026-11-28)

- `apps/daemon/src/core/events/event-bus.ts`: emitting never waits for subscribers; a failing subscriber is logged
  and isolated. Event types live in `packages/contracts/src/events` with the permission needed to receive each.
- `apps/daemon/src/core/jobs/job-queue.ts` over the `jobs` table: a job is leased by flipping `queued` → `running`
  (lease renewed while it runs), with limits globally, per type, and one job at a time per key. Failures retry with
  backoff up to `maxAttempts`. Cancelling aborts a running job; stopping the daemon gives jobs a grace period, then
  aborts them as *interrupted*. Interrupted jobs (also the `running` rows left by a crash) are re-queued when their
  handler is safe to repeat (`onInterrupted: "retry"`) or failed. Finished jobs are pruned after 7 days.
- Deployments are `deployment.run` jobs keyed by service, enqueued in the same transaction as the deployment row,
  so a deployment interrupted by a restart starts over instead of failing.
- Audit entries are still written in the same transaction as the change they record, not from the bus, so they
  can't be lost.
