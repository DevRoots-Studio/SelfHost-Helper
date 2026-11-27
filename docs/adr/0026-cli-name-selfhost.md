# ADR-0026: The CLI is called `selfhost`

- **Status:** Accepted
- **Date:** 2026-11-27

## Decision

- Command-line tool: **`selfhost`** (e.g. `selfhost pair`, `selfhost update`, `selfhost backup`).
- Supervisor binary: `selfhost-supervisor`.
- Environment variables use the `SELFHOST_` prefix (e.g. `SELFHOST_TELEMETRY=0`, `SELFHOST_DATA_DIR`).

## Consequences

- Descriptive and easy to remember for non-developers.
- Must check for name clashes in package registries (npm, Homebrew, apt) before first release; publish under the
  organization scope where needed (e.g. `@devroots/selfhost`).
