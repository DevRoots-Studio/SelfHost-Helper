# ADR-0045: Rust apps are built with a managed rustup toolchain

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

Rust is the last language in roadmap item 1. Rust's own installer is rustup: a small
`rustup-init` binary that installs rustup, which then installs toolchains (`stable`, `1.82.0`,
`nightly-…`) and verifies each one against its channel manifest. Apps choose a toolchain with
`rust-toolchain.toml` (or the older `rust-toolchain`). Rust builds a native binary, so the build
needs the platform's linker: `cc` on Linux, the Xcode command line tools on macOS, and the MSVC
build tools on Windows.

## Decision

- **A pinned rustup-init** (1.29.3), with the SHA-256s the archive at static.rust-lang.org
  publishes for each target, downloaded on first use to `<dataDir>/tools/rustup/<version>`. It
  runs with `--no-modify-path --profile minimal --default-toolchain none`, so it installs rustup
  into `<dataDir>/runtimes/rust` (`RUSTUP_HOME`, and `CARGO_HOME` for proxies and the
  registry) and touches nothing of the user's: not their PATH, not `~/.rustup` or `~/.cargo`.
  `SELFHOST_RUSTUP_DIST` points at a mirror.
- **The app's toolchain** comes from `rust-toolchain.toml`'s `channel`, the plain
  `rust-toolchain` file, or else `stable`.
  - It's installed with the minimal profile when it isn't there yet. An installed one is used
    as it is, with no update on every deploy, so deploys work offline.
  - Only rustup channels are accepted (`stable`, `beta`, `nightly`, versions, dated); anything
    else builds with stable.
  - `RUSTUP_TOOLCHAIN` pins the plan's toolchain, and `RUSTUP_AUTO_INSTALL=0` stops rustup
    from installing others by itself.
- **The computer's own cargo** is used when rustup can't be set up (offline on first use, a
  locked-down machine).
- **Build and run:**
  - `cargo fetch` (`--locked` with a Cargo.lock) installs, then
    `cargo build --release --target-dir .selfhost/target --bin <name>` builds, and the binary
    runs from `.selfhost/target/release/` (`.exe` added on Windows).
  - `.selfhost` keeps the build out of the app's own `target` folder, out of detection and out
    of Docker build contexts.
  - The binary is the one `cargo run` would pick: `default-run`, the bin named like the
    package, or the only one.
- **Detection:**
  - Axum, Actix Web, Rocket, Poem, Warp, Salvo, Tide and Hyper are named from the
    dependencies.
  - Rocket reads `ROCKET_PORT`/`ROCKET_ADDRESS`, so the plan says to set them.
  - Workspaces and libraries ask for a start command.
  - The app name comes from the package name.
- **Docker** builds in `docker.io/library/rust:<version>` (`1` for stable, the image's newest;
  `docker.io/rustlang/rust:nightly` for nightly) and runs the release binary there.
- **The editor** highlights Rust (`@codemirror/lang-rust`) and TOML (`Cargo.toml`,
  `pyproject.toml`).

## Consequences

- A Rust app builds on a fresh machine with only the platform's linker installed. The first
  build downloads a minimal toolchain (about 80 MB) and the app's crates; later ones reuse them.
- Without a linker the build fails with the compiler's own message. This is explained in the
  docs rather than worked around.
- Dated nightlies in Docker use the image's current nightly instead.
