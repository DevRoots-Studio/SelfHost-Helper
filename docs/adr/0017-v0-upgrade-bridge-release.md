# ADR-0017: v0 → v1 via an opt-in bridge release and an importer

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Existing v0 users run real apps through it. A forced upgrade to a rebuilt product risks breaking their servers. v0
stores its data in Electron's `userData` folder: `data.json` (st.db; tables `projects` and `categories`) and, on older
installs, `projects.sqlite` / `projects.sqlite.backup_*` (Sequelize).

## Decision

1. **Bridge release (v0.41.x)** shipped through v0's existing auto-updater. It:
   - takes a full backup of v0 data,
   - shows a "V1 is available" screen explaining what changes,
   - offers **Upgrade** (opt-in) or **Stay on v0**.
2. **Upgrade** switches the updater to the v1 channel and installs v1 **over v0 with the same `appId`** (one app in the
   Start menu / Applications).
3. On first launch, v1 runs the **v0 importer**: finds v0 data, maps categories, projects, env, icons, overview layouts,
   tunnel settings and runtime selections into a workspace on the local daemon, and **adopts still-running v0 processes**
   rather than killing them. Import is idempotent and re-runnable from Settings.
4. Users who stay on v0 remain on a `v0` update channel that receives maintenance fixes from the `v0` branch.

## Consequences

- No one is forced onto V1; V1 adoption is measured (ADR-0016) before v0 maintenance ends.
- The importer needs fixture-based tests for every v0 data shape (st.db, legacy SQLite, partial/corrupt files).
- Encrypted tunnel tokens in v0 (`encryptedTunnelToken`) must be decrypted by the client's main process (same machine,
  same safeStorage) and re-encrypted into the daemon's secret store.

## Implementation notes (2026-12-07)

- The importer runs in the V1 desktop app: the main process reads `data.json` and decrypts v0's
  tunnel tokens (Electron's async `safeStorage` reads what v0's sync one wrote), and the page
  creates the apps through the engine's API. It's offered to the owner on first launch, in place
  of the first-run guide, and from Settings → About.
- Running v0 processes aren't adopted: v0 stops its apps when it quits for the update. The
  importer starts the apps v0 started with the computer instead.
- `projects.sqlite` alone (v0 before st.db) isn't read: v0 converts it the next time it opens,
  which the bridge release does.
