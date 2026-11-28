# 03 — Daemon

NestJS (Fastify adapter) + oRPC, Node 22+ (ADR-0006).

## Layering inside each module

```
api/          oRPC procedure implementations (thin): auth context → permission guard → call application service
application/  use cases; orchestrates domain + repositories + plugins; emits domain events
domain/       pure logic (or imported from packages/domain)
infra/        repositories, tool wrappers, external clients
```

Rules: business logic never lives in `api/`; `application/` never touches Fastify/oRPC types; everything I/O is behind
an interface so it can be faked in tests.

## Modules

| Module | Responsibility | Notes |
|---|---|---|
| **core/config** | Load + validate daemon config (file, env, flags) with Zod | Data dir, DB dialect, listeners, telemetry |
| **core/db** | Drizzle connection (SQLite/Postgres), migrations at startup (after backup) | ADR-0007 |
| **core/events** | Typed in-process event bus | ADR-0023 |
| **core/jobs** | DB-backed job queue + worker pool | ADR-0023 |
| **core/secrets** | Encrypt/decrypt secrets at rest | Key from OS keychain (desktop) or key file/env (server) |
| **identity** | Users, devices, pairing, invites, sessions, tokens, TOTP | ADR-0008 |
| **authz** | Permission registry, roles, overrides, policy guard | ADR-0009 |
| **workspace** | Workspace settings, members | |
| **audit** | Persist audit events from the bus; query API | |
| **projects** | Projects, categories, ordering | |
| **services** | Services, env, sources, lifecycle commands | |
| **detection** | Run detectors over a source, rank plans | [09](09-detection-pipeline.md) |
| **deployments** | Deployment state machine; orchestrates driver calls via jobs | |
| **drivers** | Registry of driver plugins; routing per service | [08](08-execution-and-supervision.md) |
| **supervisor-link** | Connect/reconcile with `selfhost-supervisor` | ADR-0013 |
| **runtimes** | Managed runtimes (Node, Python, Java, .NET, Go, …): list/install/uninstall/resolve | Evolved from v0 runtimeService |
| **toolchain** | Host tool discovery, capability map, managed tools, safe tool execution | ADR-0015 |
| **git** | Clone/pull/status/diff/stage/commit/push/branches/remotes; uses `git` CLI via toolchain | from v0 gitService |
| **github** | Repo browse/import, auth via `gh` or token/device flow, webhooks (later) | provider |
| **files** | Sandboxed file read/write/list/rename/delete within project roots; watcher | path validation from v0 |
| **search** | ripgrep search (managed binary) | from v0 searchService |
| **editor** | LSP gateway: spawn language servers on the daemon, bridge over WS | from v0 lspBridge |
| **terminal** | PTY sessions (shell in project dir, attach to app stdin) over WS | `TERMINAL` permission |
| **network** | Exposures: Cloudflare quick/named tunnels, Tailscale, domains, port allocation | providers |
| **observability** | Log store, metrics store, health checks, exporters | [12](12-observability.md) |
| **backups** | Config + data backups, restore, schedules | |
| **scheduler** | Scheduled tasks (cron-like): restart, backup, pull+redeploy, custom commands | v0 roadmap item |
| **notifications** | Alerts on crash/health/deploy events → providers | |
| **importer** | v0 → v1 import | ADR-0017 |
| **updates** | Report daemon version, check for updates, coordinate self-update | |
| **telemetry** | PostHog client with catalogue + scrubbing | ADR-0016 |
| **gateway** | oRPC HTTP handler + WebSocket stream gateway; per-subscriber permission filtering | [05](05-api-and-transport.md) |

## Startup sequence

1. Load config → acquire single-instance lock in data dir.
2. Open DB → backup → migrate.
3. Load secrets key.
4. Start event bus, job workers (paused).
5. Toolchain probe (fast path; slow probes continue in background).
6. Connect to supervisor (start it if needed) → **reconcile** running apps with DB state.
7. Start listeners (local pipe always; TCP/TLS only if remote access enabled).
8. Resume jobs; run autostart for services not already running.
9. Emit `daemon.ready`.

## Shutdown

Graceful: stop accepting requests → drain jobs to a checkpoint → flush logs/metrics → close streams → exit.
**Apps are not stopped** (they belong to the supervisor / Docker / Kubernetes) unless the owner chose "stop apps when
daemon stops".

## Data directory

```
<dataDir>/
  daemon.json          config
  db.sqlite            (if SQLite)
  secret.key           secrets key, only where there is no OS keychain (otherwise it lives in the keychain)
  tls/                 remote-access key and self-signed certificate (ADR-0010)
  logs/<serviceId>/    log segments (written by supervisor or driver log collectors)
  metrics/             (if not stored in DB)
  backups/
  tools/               managed tools (git, cloudflared, ripgrep, …)
  runtimes/            managed runtimes
  workspaces/          default location for cloned sources
  run/                 pipe/socket, pid, lock files
```

Default `dataDir`: per-user app data on desktop (`%APPDATA%`, `~/Library/Application Support`, `$XDG_DATA_HOME`);
`/var/lib/selfhost-helper` for system service mode.
