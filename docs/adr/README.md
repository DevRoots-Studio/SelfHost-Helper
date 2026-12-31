# Architecture Decision Records

An ADR captures one significant decision: the context, what we chose, what we gave up, and what it costs us.

## Rules

1. One decision per ADR. Numbered sequentially, never renumbered.
2. ADRs are **append-only** once `Accepted`. To change a decision, write a new ADR and mark the old one `Superseded by ADR-XXXX`.
3. Status lifecycle: `Proposed` → `Accepted` → (`Deprecated` | `Superseded`).
4. Copy [`0000-template.md`](0000-template.md) to start a new one.

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-record-architecture-decisions.md) | Record architecture decisions | Accepted |
| [0002](0002-ground-up-rebuild.md) | Rebuild V1 from zero instead of refactoring v0 | Accepted |
| [0003](0003-client-daemon-topology.md) | Split into a client app and daemons | Accepted |
| [0004](0004-workspace-is-a-daemon.md) | One daemon = one workspace; no central service (yet) | Accepted |
| [0005](0005-monorepo-pnpm-turborepo.md) | TypeScript monorepo with pnpm workspaces + Turborepo | Accepted |
| [0006](0006-daemon-stack.md) | Daemon stack: Node 22+, NestJS, oRPC | Accepted |
| [0007](0007-dual-database-drizzle.md) | Drizzle with hand-written SQLite **and** Postgres schemas | Accepted |
| [0008](0008-device-pairing-auth.md) | Authentication by device pairing and rotating tokens | Accepted |
| [0009](0009-bitwise-permissions.md) | Custom roles on BigInt bitwise permissions | Accepted |
| [0010](0010-transport-security.md) | Transport: local pipes, remote TLS with certificate pinning | Accepted |
| [0011](0011-built-in-plugin-seams.md) | Detectors, drivers and providers as built-in plugins | Accepted |
| [0012](0012-execution-drivers.md) | Execution drivers: native, Docker, Kubernetes | Accepted |
| [0013](0013-native-supervisor-process.md) | A separate supervisor process keeps native apps alive across daemon restarts | Accepted |
| [0014](0014-local-daemon-lifecycle.md) | Local daemon runs as a per-user agent by default | Accepted |
| [0015](0015-toolchain-capability-map.md) | Toolchain discovery and capability map with graceful degradation | Accepted |
| [0016](0016-observability-and-analytics.md) | OpenTelemetry-based exporters from day one; PostHog for maintainer analytics | Accepted |
| [0017](0017-v0-upgrade-bridge-release.md) | v0 → v1 via an opt-in bridge release and an importer | Accepted |
| [0018](0018-unsigned-distribution.md) | Ship without code-signing certificates | Accepted |
| [0019](0019-ci-cd-pipeline.md) | CI/CD on GitHub Actions with a cross-OS matrix | Accepted |
| [0020](0020-remote-access-without-relay.md) | Remote access via Cloudflare Tunnel / Tailscale; relay deferred | Accepted |
| [0021](0021-onboarding-and-sample-apps.md) | Guided onboarding with optional sample apps | Accepted |
| [0022](0022-client-ui-stack.md) | Client UI: TanStack Start (SPA mode) inside Electron | Accepted |
| [0023](0023-persistent-job-queue-and-event-bus.md) | In-process event bus + database-backed job queue (no Redis) | Accepted |
| [0024](0024-ids-and-time.md) | UUIDv7 identifiers and epoch-millisecond timestamps | Accepted |
| [0025](0025-caddy-for-domains-and-https.md) | Caddy for custom domains and HTTPS of user apps | Accepted |
| [0026](0026-cli-name-selfhost.md) | The CLI is called `selfhost` | Accepted |
| [0027](0027-one-click-databases-docker-only.md) | One-click databases for user projects (Docker only in V1) | Accepted |
| [0028](0028-log-storage-compressed-segments.md) | App logs stored as compressed segment files | Accepted |
| [0029](0029-single-window-single-instance-client.md) | Single-window, single-instance client | Accepted |
| [0030](0030-resource-limits.md) | Resource limits only for containerized services; accurate metrics everywhere | Accepted |
| [0031](0031-license-polyform-shield.md) | License V1 under PolyForm Shield 1.0.0 | Accepted |
| [0032](0032-daemon-packaging-and-integrity.md) | Daemon shipped as a compiled folder with a signed integrity manifest | Accepted |
| [0033](0033-sample-apps-distribution.md) | Sample apps live in the monorepo and ship as standalone archives | Accepted |
| [0034](0034-push-to-deploy.md) | Push-to-deploy via `git ls-remote` polling, with optional webhooks | Accepted |
| [0035](0035-client-ui-foundation.md) | Client UI foundation: Base UI, T3 Code–style design, Effect atoms, React Compiler | Accepted |
| [0036](0036-app-workbench.md) | App workbench: files, console and Cloudflare tunnels | Accepted |
| [0037](0037-python-apps-with-uv.md) | Python apps run with a managed uv, in a `.venv` inside the app | Accepted |
| [0038](0038-go-apps.md) | Go apps are built with the newest Go that meets go.mod, into `.selfhost/bin` | Accepted |
| [0039](0039-local-sign-in-again.md) | The engine's own computer signs its owner in again over the local pipe | Accepted |
| [0040](0040-java-apps.md) | Java apps run on a managed Temurin JDK, built by a managed Maven or Gradle | Accepted |
| [0041](0041-dotnet-apps.md) | .NET apps are published with a managed .NET SDK | Accepted |
| [0042](0042-git.md) | Git runs the computer's own Git, never interactively | Accepted |
| [0043](0043-ruby-apps.md) | Ruby apps run on a pinned, verified Ruby build | Accepted |
| [0044](0044-php-apps.md) | PHP apps run on a managed PHP and Composer | Accepted |
| [0045](0045-rust-apps.md) | Rust apps are built with a managed rustup toolchain | Accepted |
| [0046](0046-motion.md) | Motion is short, purposeful and comes from shared curves | Accepted |
| [0047](0047-python-poetry-pipenv-lockfiles.md) | Poetry and Pipenv lockfiles install as exact pins through uv | Accepted |
| [0048](0048-scheduled-redeploys.md) | Scheduled redeploys are queued jobs, with a small built-in cron reader | Accepted |
| [0049](0049-apps-set-up-by-hand.md) | Any app can be set up by hand: its runtime, commands, port kind and time to start | Accepted |
| [0050](0050-metrics-history-rollups.md) | Metrics history as minute and hour rollups in the database | Accepted |
| [0051](0051-workspace-backups.md) | Workspace backups: a portable file sealed with a passphrase | Accepted |
| [0052](0052-caddy-config-file-and-restart.md) | Caddy runs from a config file the engine writes, with its admin API off | Accepted |
| [0053](0053-databases-as-apps-from-images.md) | One-click databases are apps of their own, run from ready-made images | Accepted |
| [0054](0054-unguessable-pipe-names-on-windows.md) | Windows pipe names end with a per-user secret | Accepted |
| [0055](0055-engine-login-agents.md) | How the engine starts at login on each system | Superseded by 0059 |
| [0056](0056-update-channels-v0-and-v1.md) | v0 and V1 share the GitHub releases, on separate update channels | Accepted |
| [0057](0057-engine-runs-from-a-copy-per-version.md) | The engine runs from a copy per version, outside the app | Superseded by 0059 |
| [0058](0058-swapping-the-engine-after-an-update.md) | The app swaps an older engine for its own after an update | Superseded by 0059 |
| [0059](0059-engine-as-one-executable-installed-apart.md) | The engine is one executable, installed apart from the desktop app | Accepted |
| [0060](0060-remote-access-tunnels-and-subdomains.md) | Remote access over Cloudflare tunnels, purpose-built subdomains, and web invite links | Accepted |
| [0061](0061-android-app.md) | The Android app is the same interface in a Capacitor shell, a client only | Accepted |
