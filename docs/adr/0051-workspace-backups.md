# ADR-0051: Workspace backups: a portable file sealed with a passphrase

- **Status:** Accepted
- **Date:** 2026-12-06
- **Deciders:** Dead Signal

## Context

11-data-and-persistence asks for `selfhost backup` / Settings → Backups: the database and the
secrets (encrypted with a user passphrase) in a single archive, and a restore that checks version
compatibility. Nothing existed: losing the engine's data folder (a dead disk, a reinstall) lost
every app's settings, its secrets and the team.

Two facts shape the design:

- The engine never replaces its secret key (core/secrets): every sealed value in the database
  (secret settings, tunnel tokens, webhook secrets) would become unreadable.
- The engine runs on SQLite or Postgres (ADR-0007), and people move from one to the other.

## Decision

- **A backup is one file**, `<workspace>-<time>.selfhost-backup`: gzipped JSON with
  - a manifest: format version, the engine version that made it, the database schema version
    (how many migrations it had run), when, the workspace's id and name, and whether it was made
    by hand or on schedule;
  - **every workspace table as rows of plain JSON**, the same whichever database made it, so a
    SQLite backup restores into Postgres and back;
  - **sealed values sealed again with the passphrase**: each is opened with the engine's key and
    sealed with a key derived from the passphrase (scrypt, AES-256-GCM, the engine's own
    `SecretBox` format). **The engine's key never leaves it.** A sealed check value tells a wrong
    passphrase from a damaged file.
- **Left out:** the job queue (transient) and metrics history (bulky, rebuilt as apps run); log
  segments and managed runtimes (files the engine rebuilds or downloads); **app folders**, the
  user's own files, usually in Git.
- **Making backups** (Manage backups permission, audited): by hand ("Back up now"), and daily at
  a time once set, keeping the newest N (default 7). Both need a passphrase, which the engine
  keeps sealed with its own key and never gives back. Files live in `<dataDir>/backups/`
  (owner-only), and can be downloaded and deleted.
- **Restoring** (from a listed backup or an uploaded file, with its passphrase): everything is
  checked first (it's a backup, the passphrase opens it, its schema isn't newer than this
  engine's), changing nothing if not. Then every app stops, the workspace tables are replaced
  in one transaction, with each sealed value sealed again under **this** engine's key, and the
  engine **shuts down gracefully**. Its next start runs the normal startup on the restored data:
  apps set to start with the computer start, the rest stay stopped, watchers, schedules and
  tunnels pick up the restored settings. The desktop app starts the local engine again; on a
  server, the service manager does.

## Consequences

- A dead disk costs the apps' configuration nothing, as long as a backup is kept elsewhere
  (download it, or keep `<dataDir>/backups/` on another drive).
- Moving to another computer, or from SQLite to Postgres, is a backup and a restore.
- A restore ends every session whose device isn't in the backup; on the engine's own computer
  the app signs back in by itself (ADR-0039).
- A forgotten passphrase means a backup can't be restored. It isn't recoverable by design.
- App folders aren't backed up; per-app data snapshots (02-domain-model "Backup", scope `data`)
  and Docker volumes are a later change.
