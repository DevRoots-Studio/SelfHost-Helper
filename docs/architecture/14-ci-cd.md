# 14 — CI/CD (our own pipeline)

GitHub Actions (ADR-0019).

## Workflows

| Workflow | Trigger | Jobs |
|---|---|---|
| `ci.yml` | PR, push to `v1`/`main` | `lint` · `format` · `typecheck` · `unit` · `db` (matrix: sqlite, postgres service container) · `contracts` (API + permission registry + telemetry catalogue snapshots) · `boundaries` (dependency rules) · `build` (matrix: windows, macos, ubuntu) |
| `e2e.yml` | nightly, `release/*`, label `run-e2e` | Playwright Electron E2E (matrix OS) against a real daemon; onboarding with sample apps |
| `drivers.yml` | nightly, changes under `plugins/drivers/**` | Driver conformance: native (matrix OS), docker (ubuntu), kubernetes (`kind` on ubuntu) |
| `supervisor.yml` | changes under `apps/supervisor/**`, nightly | Crash/reconnect/adoption tests per OS |
| `importer.yml` | changes under importer, nightly | v0 fixture imports (st.db, legacy SQLite, corrupt/partial files) |
| `release.yml` | Changesets "Version Packages" PR merged | Build + package client per OS, daemon binaries, Docker multi-arch image → GHCR, install script; V8-bytecode compile + integrity manifest signed with our Ed25519 release key (ADR-0032); sample archives (ADR-0033); checksums, SBOM (Syft/CycloneDX), provenance attestations; publish GitHub Release; update channels |
| `v0-maintenance.yml` | push to `v0` | v0's existing lint/typecheck/build + release on `v0` channel |
| `codeql.yml` | weekly + PR | CodeQL JS/TS |

## Principles

- **Turborepo affected-only** on PRs; full runs nightly.
- **Remote cache** for Turborepo (GitHub Actions cache).
- **Required checks** on `v1` (later `main`): ci.yml jobs.
- **Native addons** prebuilt per OS/arch in CI (prebuildify) and shipped; no compiler needed on user machines.
- **Renovate** grouped updates, automerge for dev-deps patch with green CI.
- **Secrets** used only in `release.yml`, from the `production` environment, which only tag builds
  use (pull requests never see it). Today that's `SELFHOST_RELEASE_KEY`: the Ed25519 release key (PKCS#8 PEM, made with
  `openssl genpkey -algorithm ed25519`) that signs the engine's file list. A `v*` tag won't build
  without it. Its public half is built into each app, which checks the engine it ships with.
  After packaging, every installer job checks the packaged engine against its list the same way
  (`apps/client/scripts/check-packaged.mjs`), because the packager can leave files out.

## Release flow

```mermaid
flowchart LR
    PR[PRs with changesets] --> M[merge to v1]
    M --> VP[Changesets opens<br/>'Version Packages' PR]
    VP --> R[merge → release.yml]
    R --> B[build matrix]
    B --> P[publish: GitHub Release,<br/>GHCR, update feeds]
    P --> CH{channel}
    CH --> beta
    CH --> stable
```

Pre-releases (`-beta.N`) publish to the `beta` channel; promoting to `stable` is a manual workflow dispatch.
