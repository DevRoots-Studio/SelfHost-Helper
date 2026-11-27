# ADR-0007: Drizzle with hand-written SQLite and Postgres schemas

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Desktop installs need a zero-setup embedded database. Server installs with teams and long metric history benefit from
Postgres. Drizzle requires a separate schema per dialect.

## Decision

- **SQLite** is the default; **Postgres** is a supported alternative selected by daemon configuration.
- Two hand-written Drizzle schemas: `packages/db/src/sqlite/` and `packages/db/src/pg/`, kept structurally identical.
- All data access goes through **repository interfaces**; each has a SQLite and a Postgres implementation (sharing code
  where Drizzle allows).
- A **shared repository test suite** runs every repository against both dialects in CI. A schema-parity test compares
  the two schemas' tables/columns.
- Portable column conventions (ADR-0024): UUIDv7 as text, timestamps as epoch milliseconds, JSON as `text` (SQLite) /
  `jsonb` (Postgres), permission bitfields as decimal `text`.
- Migrations generated per dialect with drizzle-kit and shipped with the daemon; applied automatically at startup after
  a backup.
- A `selfhost db migrate-to-postgres` command copies a SQLite workspace into Postgres.

## Consequences

- **Positive:** explicit, debuggable SQL per dialect; no lowest-common-denominator ORM magic.
- **Negative:** every schema change is made twice. The parity test and shared suite make forgetting one side a CI failure.

## Alternatives considered

- **Postgres everywhere via PGlite** — single schema, but younger and slower under sustained load.
- **Kysely** — one query builder for both, but weaker schema/migration tooling.
