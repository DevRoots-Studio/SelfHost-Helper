# ADR-0053: One-click databases are apps of their own, run from ready-made images

- **Status:** Accepted (implements ADR-0027)
- **Date:** 2026-12-06
- **Deciders:** Dead Signal

## Context

ADR-0027 decided one-click databases (Postgres, MySQL/MariaDB, Redis, MongoDB), in Docker only,
with generated credentials, a persistent volume and connection settings injected into apps.
It left open where a database lives in the model and how the Docker driver, which only built
images from app plans, runs one.

The UI shows one service per app everywhere (Overview, Console, settings), so a database as a
second service inside someone's app would be invisible or need every screen to change.

## Decision

- **A database is an app of its own** (kind `database`): it's listed like any app, with its
  Overview (live and recorded CPU and memory), Console (its output) and settings, and can be
  stopped, restarted, backed up with the workspace and removed like one.
- Its plan names a **ready-made image** (`plan.image`: name with registry and exact tag, port
  inside the container, data path, arguments). The Docker driver **pulls** it instead of
  building, publishes it on the app's own port on `127.0.0.1`, and mounts a **Docker volume** of
  its own (`selfhost-<service>-data`) at the data path. Images are fully qualified
  (`docker.io/library/…`) so Podman's `docker` accepts them without asking.
- A **catalogue** in `@selfhost/contracts` lists PostgreSQL 17, MySQL 8.4, MariaDB 11, Redis 7
  and MongoDB 8, with exact tags, each one's settings for creating its user and database, and its
  connection URL.
- **Adding one** generates a user and a 24-byte random password, kept as secret settings, and
  starts it. Passwords never go on a command line (Redis reads its own from a setting inside the
  container), since every account on the computer can see command lines.
- **Connecting an app** (its settings → Environment) adds the connection URL
  (`DATABASE_URL`, `REDIS_URL`, `MONGODB_URL`) as a secret setting, built from the database's
  settings and port.
- **Removing** stops it and forgets what the driver kept (a new `Driver.forget`: the container
  and images, for every app); the data volume goes only when asked ("Delete its data too").

## Consequences

- Apps on this computer reach databases at `127.0.0.1:<port>`; apps in Docker reach them through
  the host (a shared Docker network is a later change).
- Changing a database's password isn't offered yet; the URL given to connected apps would need
  updating with it.
- Database dumps as backups (ADR-0027) are a later change; workspace backups (ADR-0051) keep a
  database's settings and password, not its data.
