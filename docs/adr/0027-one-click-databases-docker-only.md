# ADR-0027: One-click databases for user projects (Docker driver only in V1)

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Many apps need a database (Postgres, MySQL/MariaDB, Redis, MongoDB). Non-developers cannot set one up by hand.
Running databases natively on three operating systems (installers, service management, upgrades, data directories) is a
large effort.

## Decision

- Projects can add a **database service** from a catalogue in one click: Postgres, MySQL/MariaDB, Redis, MongoDB (initial
  list).
- In V1 database services run **only with the Docker driver** (and Kubernetes, via StatefulSet). If Docker is missing,
  the capability map shows the fix ("Install Docker Desktop / Docker Engine").
- The daemon generates credentials (stored as secrets), creates a persistent volume, and **injects connection env vars**
  (e.g. `DATABASE_URL`) into the other services of the same project.
- Backups of database services use the engine's dump tool inside the container (`pg_dump`, `mysqldump`, …) and are
  scheduled through the scheduler.

## Consequences

- Users on machines without Docker can still use SQLite-based apps or external databases.
- Native database support can be added later as an additional implementation without changing the catalogue UX.
