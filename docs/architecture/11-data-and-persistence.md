# 11 — Data & persistence

## Databases (ADR-0007)

| | SQLite (default) | Postgres (optional) |
|---|---|---|
| When | Desktop, small servers | Servers with teams, long metric history |
| Driver | `better-sqlite3` (WAL mode, `synchronous=NORMAL`, busy timeout) | `postgres` (postgres.js) / `pg` |
| Config | file in data dir | connection URL in daemon config / env |

```
packages/db/
  src/
    sqlite/schema/*.ts       hand-written, dialect-specific
    pg/schema/*.ts           hand-written, dialect-specific
    repositories/
      interfaces/*.ts        ProjectRepository, ServiceRepository, …
      sqlite/*.ts
      pg/*.ts
    migrations/
      sqlite/
      pg/
  test/
    repository-suite/*.ts    runs against both dialects
    schema-parity.test.ts    compares tables/columns/indexes across dialects
```

## Portable conventions (ADR-0024)

| Concept | SQLite | Postgres |
|---|---|---|
| IDs | `text` (UUIDv7) | `text` (UUIDv7) |
| Timestamps | `integer` epoch ms | `bigint` epoch ms |
| Booleans | `integer` 0/1 | `boolean` |
| JSON | `text` (validated by Zod on read/write) | `jsonb` |
| Permission bitfields | `text` (decimal) | `text` (decimal) |
| Enums | `text` + Zod | `text` + Zod (no PG enums → easier migrations) |

Every tenant table has `workspace_id` and composite indexes leading with it. Repositories require a workspace scope
argument — there is no unscoped query method for tenant data.

## Migrations

- Generated per dialect by drizzle-kit, reviewed, committed.
- Applied automatically at daemon startup **after** a DB backup (SQLite: file copy via backup API; Postgres: logical
  dump if `pg_dump` available, otherwise warn).
- Forward-only; a failed migration aborts startup and restores the backup (SQLite).

## What is *not* in the database

- App logs → segment files ([12](12-observability.md)).
- Large blobs (icons, uploads) → `<dataDir>/blobs/` content-addressed, referenced by hash.
- Secrets → encrypted values in DB, key outside DB.

## Backups of daemon state

`selfhost backup` / Settings → Backups: DB + secrets (encrypted with a user passphrase) + config + blobs → single archive.
Restore validates version compatibility and migrates forward.

## SQLite → Postgres

`selfhost db migrate-to-postgres --url …` streams all tables in dependency order, verifies row counts, switches config.
