# 14 — CI/CD (our own pipeline)

GitHub Actions (ADR-0019). Three workflows, each running only what a change can break.

## Workflows

| Workflow          | Trigger                                                           | Jobs                                                                                                                                                                                                                                                                             |
| ----------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci.yml`          | PR, push to `main`, weekly, by hand                               | `changes` (what the PR touches) · `lint` (ESLint, Prettier) · `test` (matrix: ubuntu, windows, macos): build, typecheck, tests, then the single-file engine compiled, run, installed and uninstalled · `android` (ubuntu): the phone app's native tests, then a debug and a minified APK                                                                              |
| `release.yml`     | `v*` tag, by hand; PRs touching the packaging                     | Installers per platform (macOS Intel on tags only), the engine per platform signed into `engine.json`, an update over v1.0.0 on Windows, then a draft GitHub Release with checksums for a person to publish                                                                       |
| `walkthrough.yml` | `v*` tag, by hand; PRs touching the walkthrough                   | The full walkthrough (`scripts/walkthroughs/full.mjs`) on macOS and Linux: the real app and engine, every managed language, domains through Caddy, backups and restore                                                                                                            |

## Only what a change can break

- **Docs-only pull requests** (`*.md`, `docs/**`) are only linted: `changes` skips `test`.
- **Turborepo's cache** is kept between runs (`actions/cache` on `.turbo`, per OS; pull requests
  read main's). A package whose files, dependencies and `SELFHOST_NETWORK_TESTS` haven't changed
  replays its build, typecheck and test results instead of running them.
- **Tests that download** real runtimes (Go, Java, .NET, Ruby, PHP, Python, Rust) or pull Docker
  images are the slow ones (about three minutes of each run). They run with
  `SELFHOST_NETWORK_TESTS=1`: on pull requests that touch what they test (`plugins/`, the
  daemon's `toolchain`, `projects` and `workbench/git` modules, the lockfile, `ci.yml`), on every
  merge to `main`, and every Monday, which catches the world changing under them (a runtime
  release, a package advisory) without waiting for a change.
- **Installers** are built on pull requests only when the packaging changes; the engine on its
  own is already compiled, run and installed by `ci.yml` on every system.

- **The Android app** is tested and built when what's in it changes: `apps/mobile`, `apps/client-ui`,
  `packages/client-sdk`, the contracts or the lockfile.

## Principles

- **Native addons** prebuilt per OS/arch in CI and shipped; no compiler needed on user machines.
- **Secrets** used only in `release.yml`, from the `production` environment, which only tag builds
  use (pull requests never see it). Today that's `SELFHOST_RELEASE_KEY`: the Ed25519 release key
  (PKCS#8 PEM, made with `openssl genpkey -algorithm ed25519`) that signs the engine's file list.
  A `v*` tag won't build without it. Its public half is built into each app and engine, which
  check what they install against it.

## Release flow

```mermaid
flowchart LR
    M[merge to main, CI green] --> T[push a v* tag]
    T --> R[release.yml: installers,<br/>engines, engine.json]
    T --> W[walkthrough.yml]
    R --> D[draft GitHub Release]
    D --> P[a person tests it,<br/>then publishes it as Latest]
```

Installed apps update from the Latest release (`v1.yml`, `v1-mac.yml`, `v1-linux.yml`), and the
engine from its signed `engine.json` there.
