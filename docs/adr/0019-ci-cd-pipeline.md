# ADR-0019: CI/CD on GitHub Actions with a cross-OS matrix

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

v0 CI only lints, typechecks and builds the web bundle on Ubuntu. V1 runs on three OSs, two databases and three execution
drivers, and ships several artifacts.

## Decision

GitHub Actions, in tiers (details in [14-ci-cd](../architecture/14-ci-cd.md)):

- **Every PR:** lint, format check, typecheck, unit tests, repository tests on SQLite **and** Postgres, contract and
  permission-registry snapshot checks, build smoke on Windows/macOS/Linux. Turborepo affected-only.
- **Nightly / pre-release:** Playwright end-to-end tests of the Electron client against a real daemon; driver
  conformance on Docker and on a `kind` Kubernetes cluster; supervisor crash/reconnect tests; v0 importer fixtures.
- **Release:** Changesets for versioning and changelogs; client installers per OS; daemon binaries, multi-arch Docker
  image on GHCR and install script; checksums, SBOMs, provenance attestations; channels `stable`, `beta`, `v0`.
- **Hygiene:** Renovate, CodeQL, dependency audit, required checks and protected `main`/`v1`.

## Consequences

- More CI minutes; mitigated by affected-only runs and caching.
- Release becomes reproducible and auditable even without code signing (ADR-0018).
