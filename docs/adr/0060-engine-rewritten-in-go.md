# ADR-0060: The engine is rewritten in Go, behind the same API

- **Status:** Accepted; milestones 1 to 4 done (`engine-go/`), the switch-over below
- **Date:** 2026-12-08
- **Deciders:** Dead Signal

## Context

ADR-0059 made the engine one executable, compiled with Bun from the TypeScript daemon. It works,
but it's the TypeScript engine carried inside a JavaScript runtime:

- each build is about 120 MB, because Bun's runtime ships inside it;
- Bun can't listen on a Windows named pipe with its HTTP server, so the engine relays every
  connection from a `net` server (#147);
- native pieces (`better-sqlite3`, the keychain) need prebuilt binaries per OS and architecture;
- the engine, the supervisor and every static site each run a full JavaScript runtime (memory).

The engine is a long-running background program on users' computers and servers: Windows, macOS,
and Linux of every family (Debian/Ubuntu, Fedora/RHEL with DNF, Arch, Alpine). What matters most
is a small, dependable, self-contained executable with good process, pipe and file handling on all
three systems, and that the code stays easy to read and change.

## Options

| | Go | Rust | Zig | .NET (Native AOT) |
| --- | --- | --- | --- | --- |
| One static executable, every OS/arch from one machine | yes, `GOOS`/`GOARCH`, no C toolchain | yes, with a C toolchain or `cross` per target | yes, best-in-class cross compiling | per-OS builds; AOT needs the platform's linker |
| Size of a comparable engine | ~12 MB | ~5–10 MB | smallest | ~15–30 MB |
| Windows named pipes, process trees, services | mature (`go-winio` from Microsoft, `x/sys/windows`) | mature (`tokio`, `windows-rs`) | thin; mostly hand-written Win32 | excellent |
| SQLite without C | `modernc.org/sqlite` (pure Go) | needs C (`rusqlite` bundles SQLite) | C | needs native SQLite |
| Language stability | stable since 2012, 1.x compatibility promise | stable | pre-1.0, breaking changes between releases | stable |
| Learning curve for this team | small: plain syntax, little magic | steep (ownership, lifetimes, async) | moderate, few libraries | moderate; large runtime |
| Concurrency model for a supervisor/daemon | goroutines and channels, made for this | async (`tokio`), powerful but heavy | manual | async/await, good |

The owner doesn't want Rust's syntax and complexity. Zig isn't 1.0 and has few of the libraries
the engine needs (SQLite, zstd, HTTP server, Windows pipes, keychains). .NET is strong on
Windows, but heavier, and its single-file story on Linux and macOS is weaker. Go is what Docker,
Kubernetes, Caddy, Tailscale, Syncthing and Traefik are written in: the same kind of program
(daemons that run and supervise processes, serve HTTP and listen on local sockets, on every OS).

## Decision

- **The engine is rewritten in Go** (`engine-go/`, module
  `github.com/DevRoots-Studio/SelfHost-Helper/engine-go`): one executable, `selfhost`, holding
  the engine, the supervisor, the static file server and the command line, as in ADR-0059.
- **Nothing on the outside changes.** The Go engine is a drop-in replacement:
  - **the API** is the same contract (`packages/contracts`), served the way oRPC's OpenAPI
    handler serves it: the same methods and paths, inputs, outputs and error bodies. The desktop
    app, the client SDK and the CLI talk to either engine;
  - **the data folder** is the same: the same SQLite file and schema, migrated from the very
    same SQL files with Drizzle's bookkeeping (`__drizzle_migrations`, hashes and times), so
    either engine opens the other's folder. A test fails if `engine-go`'s copy of the migrations
    differs from `packages/db/migrations`;
  - **secrets** are sealed in the same format (AES-256-GCM, `v1.<iv>.<tag>.<data>`) with the same
    key file; tokens are hashed the same way, so sessions carry over;
  - **the supervisor protocol** (v1, ADR-0013) and **log segments** (ADR-0028: NDJSON, rotated
    at 8 MiB, zstd) are the same, so a running supervisor and its apps survive switching engines;
  - **pipes** have the same names (ADR-0054's secret on Windows), owner-only: a SID-only access
    list on Windows, a socket bound in a private folder and moved into place elsewhere.
- **Pure Go, no cgo**: every target is built from one machine with `CGO_ENABLED=0`
  (`modernc.org/sqlite`, `klauspost/compress/zstd`, `Microsoft/go-winio`, `x/sys`). Dependencies
  are pinned in `go.mod`/`go.sum`.
- **Conformance is tested against the TypeScript engine**, not just described:
  - `apps/engine/scripts/smoke.mjs` runs either engine (`SELFHOST_SMOKE_ENGINE=<path>`): start,
    pair, detect and deploy a Node app and a static site, check they answer, `selfhost status`;
  - detection fixtures are planned by both engines and must match byte for byte;
  - secrets and log segments are read by Node in the Go tests.
- **The ADRs stay the design.** The rewrite changes the language, not the decisions: where this
  engine differs, it's a milestone not done yet, listed below.

## Milestones

1. **The core loop** (done): configuration, the data-folder lock, pipes, the database and its
   migrations, the secrets key (environment or file), owner setup and sessions (setup code,
   refresh rotation and reuse detection, permissions), the supervisor (restart policy, crash
   loops, process trees, log segments), detection of Node apps and static sites, the native
   driver (install, build, start, the static file server), deployments (states, swap after a
   successful build, readiness, crashes, reconciling at start), and `selfhost status` / `pair`.
   Procedures: `system.hello`, `system.shutdown`, `auth.setupStatus`, `auth.redeemSetup`,
   `auth.refresh`, `auth.whoami`, `projects.list/get/detect/create`, `services.deploy/stop/
   deployments/logs`. Others answer `NOT_IMPLEMENTED`.
   Measured: about 12 MB per build (the Bun engine: about 120 MB); answering in 15 ms after
   start on Linux. The smoke test passes on Linux and on Windows.
2. **Parity for the desktop app** (done): the event stream (SSE), projects update/delete, settings,
   categories, logs export with secrets masked, invites and team, the OS keychain for the
   secrets key (matching `@napi-rs/keyring`'s entries, so an existing key is found), durable
   deployment jobs (ADR-0023), managed runtimes (download and verify Node, ADR-0015).
3. **The other ecosystems and drivers** (done): Python, Go, Java, .NET, Ruby, PHP and Rust
   detectors and runtimes; Docker and databases (ADR-0053), with container stats; Git and
   scheduled deployments. Each runtime is tested against its real downloads on Linux and Windows
   (opt-in: `SELFHOST_<LANG>_DOWNLOAD_TEST=1`).
4. **Network** (done): remote access over TLS (ADR-0010), Caddy and domains, tunnels, backups and
   restore, `install`/`update` (ADR-0059's commands, the same signed `engine.json`; the release
   key's public half is set with `-ldflags "-X main.releaseKey=…"`).
5. **Switch-over** (in the workflows): CI builds, smoke-tests and installs the Go engine on every
   OS; releases publish it instead of the Bun one; `apps/daemon` stays as the reference until
   then.

## Consequences

- Two engines exist until milestone 5. Every API or schema change lands in the TypeScript engine
  first (it defines the contract) and in the Go engine in the same pull request once it serves
  that procedure. The conformance tests keep them honest.
- The desktop app and SDK stay TypeScript (Electron, React): only the engine changes language.
- Contributors need Go (1.27) for `engine-go/`; nothing else in the repo does.
