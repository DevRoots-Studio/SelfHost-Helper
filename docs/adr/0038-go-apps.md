# ADR-0038: Go apps are built with the newest Go that meets go.mod, into `.selfhost/bin`

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

Go is the second language after Node and Python (status "More languages"). 10-toolchain says
runtimes are managed: downloaded from official sources, verified, kept under the data folder and
never put on the user's `PATH`. Go differs from Python in useful ways. There is one official
build per OS, and go.dev publishes the SHA-256 of each one in a JSON release list. A Go program is
compiled into one binary. Go also keeps old code building, so a `go 1.22` line in `go.mod` means
"1.22 or newer", not "exactly 1.22". Go can switch toolchains by itself (`GOTOOLCHAIN=auto`) and
reads settings from the user's `go env` file, and we want neither.

## Decision

- **The newest stable Go that meets the app's minimum.**
  - The minimum is the higher of `go.mod`'s `go` and `toolchain` lines. When neither is
    present, any Go will do.
  - The engine reads `https://go.dev/dl/?mode=json` (cached for an hour) and picks the newest
    stable release that meets the minimum.
  - The archive is downloaded and checked against the SHA-256 that list gives. It is kept at
    `<dataDir>/runtimes/go/<version>`, completed by the same install marker as Node.
  - `SELFHOST_GO_MIRROR` replaces go.dev for air-gapped installs.
- **Offline:** the newest installed Go that meets the minimum. Failing that, the `go` on the
  computer's `PATH` if it is new enough, and the deployment log says so. Otherwise the deployment
  fails with the reason.
- **Everything Go writes stays in the data folder.** Steps, the app and console commands get:
  - `GOPATH`, `GOMODCACHE` and `GOCACHE` under `<dataDir>/cache/go`;
  - `GOFLAGS=-modcacherw`, so the module cache can be deleted like any other folder;
  - `GOTOOLCHAIN=local`, so Go never downloads another toolchain;
  - `GOENV=off`, so the user's `go env -w` settings don't apply.

  The managed `go` resolves to the install, and its `bin` comes first on `PATH`.
- **Build into `.selfhost/bin` inside the app**, then run the binary from there.
  - The install step is `go mod download`, skipped when `vendor/modules.txt` exists.
  - The build step is `go build -o .selfhost/bin/ <pkg>`. With a trailing slash, Go names the
    binary itself (the package's last path element, without a `/vN` suffix, with `.exe` on
    Windows).
  - The start command is `./.selfhost/bin/<name>`. The provider turns it into an absolute path
    in the app folder and adds `.exe` on Windows.
  - `.selfhost` is skipped by detection and by the generated `.dockerignore`.
- **Detection** (`@selfhost/detector-go`) needs a `go.mod`.
  - It looks for a `main` package: the module root first, then `cmd/<name>`, then any other
    folder. Among several, it takes the root or the one named after the module, and warns that
    the others exist.
  - It names the app after the module.
  - A known web framework (Gin, Echo, Fiber, chi, Gorilla mux) shows on the review screen and
    raises confidence.
  - When the code doesn't read `PORT` (`os.Getenv`/`LookupEnv`, or Gin's `Run()` with no
    address), the review screen asks the user to make the app listen on it.
- **Docker:** the generated image builds and runs in `golang:<minimum>`.

## Consequences

- Go apps run the same on Windows, macOS and Linux without the user installing Go. The first
  deployment downloads about 70 MB; later ones reuse it, along with the module and build caches.
- Picking the newest release, not the exact version in `go.mod`, matches how Go itself treats
  that line and keeps security fixes coming. An app that truly needs an old toolchain can set its
  own build command.
- The binary lives in the app folder (`.selfhost/bin`), so it is visible in the Code tab and
  survives restarts. Rebuilding replaces it.
- The `golang` image is large (about 300 MB compressed). A multi-stage image with a slim runtime
  is possible later, but cgo binaries and CA certificates make that a separate decision.
- Telemetry is left as Go sets it by default: local only, never uploaded.
