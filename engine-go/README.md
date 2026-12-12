# engine-go

SelfHost Helper's engine in Go (ADR-0060): one executable, `selfhost`, with the engine, the
supervisor, the static file server and the command line. A drop-in for the TypeScript engine
(`apps/daemon`, compiled by `apps/engine`): the same API, data folder, supervisor protocol and
log format. Milestones 1 (the core loop), 2 (parity for the desktop app) and 3 (every ecosystem,
Docker and databases) are done; the ADR lists what follows.

```sh
go test ./...                              # unit tests; detection is compared with the
                                           # TypeScript engine when `pnpm build` has run
go build -o bin/selfhost ./cmd/selfhost    # this OS (bin/ is ignored)
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o bin/selfhost.exe ./cmd/selfhost

# The smoke test the Bun engine passes, run on this build:
SELFHOST_SMOKE_ENGINE="$PWD/bin/selfhost" pnpm --filter @selfhost/engine run smoke
```

Set the version with `-ldflags "-X main.version=1.2.0"`. Release builds also set
`main.releaseKey` to the release key's public half (SPKI PEM, its line breaks written as `\n`, or
the base64 of its DER), which `selfhost update` checks `engine.json.sig` against; a build without
it can't update itself.

| Package               | What it is                                                          |
| --------------------- | ------------------------------------------------------------------- |
| `cmd/selfhost`        | the entry point: `serve`, `supervisor`, `static-server`, the CLI    |
| `internal/install`    | `start`, `stop`, `install`, `uninstall`, `update` (ADR-0059)        |
| `internal/engine`     | `serve`: configuration, the data-folder lock, listening, shutdown   |
| `internal/api`        | the API, served as oRPC's OpenAPI handler does; the access gate     |
| `internal/auth`       | owner setup, sessions, refresh rotation, permissions                |
| `internal/projects`   | projects and services, the deployment runner, ports and readiness   |
| `internal/detect`     | folder detection for every ecosystem, as the TypeScript engine does |
| `internal/native`     | the native driver: runtimes, install/build steps, the static server |
| `internal/supervisor` | the supervisor, its protocol v1, and the engine's client for it     |
| `internal/logs`       | log segments: NDJSON, rotated and zstd-compressed                   |
| `internal/db`         | SQLite, migrated from a copy of `packages/db/migrations/sqlite`     |
| `internal/secretbox`  | secrets at rest (AES-256-GCM) and where the key is found            |
| `internal/keychain`   | the key in the OS keychain, in the TypeScript engine's entries      |
| `internal/stats`      | app CPU and memory (process table or Docker), and their history     |
| `internal/jobs`       | background jobs (ADR-0023): leases, retries, interrupted work       |
| `internal/automation` | push-to-deploy, webhooks and schedules (cron, with JS's DST rules)  |
| `internal/gitcli`     | runs the computer's Git, never asking for anything on a terminal    |
| `internal/workbench`  | an app's files, search (ripgrep or built in) and its Git tab        |
| `internal/backups`    | workspace backups (ADR-0051), opened by either engine               |
| `internal/domains`    | apps' domains with automatic HTTPS, through a managed Caddy         |
| `internal/download`   | managed downloads: checked against a pinned digest, then unpacked   |
| `internal/tunnels`    | public addresses through Cloudflare's tunnels (cloudflared)         |
| `internal/remote`     | remote access over HTTPS, with the TypeScript engine's key and pin  |
| `internal/docker`     | apps and databases in containers, with the same images and names    |
| `internal/runtimes`   | managed runtimes for every ecosystem, downloaded and verified       |
| `internal/platform`   | the data folder, pipe names and owner-only pipes per OS             |
| `internal/contract`   | the JSON shapes of `packages/contracts` this engine serves          |

When a migration is added to `packages/db/migrations/sqlite`, copy it into
`internal/db/migrations` too: a test fails until both match.
