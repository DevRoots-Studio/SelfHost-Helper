# ADR-0024: UUIDv7 identifiers and epoch-millisecond timestamps

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Data must be portable between SQLite and Postgres (ADR-0007), importable from v0 (integer IDs + optional `uuid`), and
safe to expose in URLs and to future multi-daemon sync.

## Decision

- Primary keys: **UUIDv7** stored as `text` (time-ordered, index-friendly, globally unique). Optionally a short
  human-readable **slug** for projects/services.
- Timestamps: **epoch milliseconds** as integers (`integer` in SQLite, `bigint` in Postgres); converted to `Date` at the
  repository boundary; always UTC.
- v0 integer IDs are not reused; the importer stores a `legacy_v0_id` mapping for idempotent re-imports.

## Consequences

- No dialect-specific date/UUID types in queries.
- Sorting by ID approximates creation order.
