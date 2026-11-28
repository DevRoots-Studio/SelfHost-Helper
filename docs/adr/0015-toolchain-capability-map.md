# ADR-0015: Toolchain discovery and capability map with graceful degradation

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The daemon depends on host tools it does not control: `git`, `gh`, `docker`, `kubectl`, `cloudflared`, `tailscale`,
language runtimes and package managers. They may be missing, outdated, unauthenticated or broken. v0 mostly assumed they
were present.

## Decision

- A **Toolchain** module probes the host at startup, on demand, and when PATH changes: for each tool it records
  presence, path, version, and — where meaningful — auth/health (`gh auth status`, `docker info`, kube context
  reachability, tailscale status).
- Results form a **capability map**. Every feature and plugin **declares** required and optional capabilities. Each
  feature is therefore `ready`, `degraded` (works with reduced function) or `unavailable` — with a machine-readable reason
  and a **fix action**: install a managed copy, sign in, start a service, or open documentation.
- **Managed tools:** where licensing and size allow, the daemon can download a private copy into its tools directory
  (runtimes, portable Git on Windows, cloudflared, ripgrep). Managed copies never modify system PATH.
- **Fallbacks:** no `gh` → GitHub REST API with a token or device-flow sign-in; no `git` → managed portable Git, with
  read-only isomorphic-git as a last resort; no Docker → native driver.
- Tool invocations go through one wrapper: timeouts, cancellation, output size limits, structured errors, and no shell
  interpolation of user input.

## Consequences

- The UI never shows a dead button; it shows why and how to fix.
- Capability declarations are tested: a feature using a tool it did not declare fails tests.

## Implementation notes (2026-11-28)

- **Finding tools.** `findExecutable` (daemon `core/tools`) searches PATH and then each OS's usual install folders
  (Homebrew, `/snap/bin`, `Program Files\Git\cmd`, WinGet links, `~/.bun/bin`, …), because a daemon started at login
  often has a reduced PATH. A copy the daemon downloaded itself (`<dataDir>/tools/…`, e.g. cloudflared) wins over the
  system's.
- **Running tools.** `runTool` is the one wrapper: argument arrays, no shell, a timeout, `AbortSignal` cancellation,
  1 MiB output caps and a non-interactive environment (`GIT_TERMINAL_PROMPT=0`, `GH_PROMPT_DISABLED=1`, …). Windows
  `.cmd`/`.bat` shims (npm, pnpm) need cmd.exe, so they run through it only when no argument contains a cmd.exe
  metacharacter. A non-zero exit is a result; only "couldn't run / timed out / cancelled" are errors.
- **The map.** All tools are probed in parallel (well under a second on a typical machine), then deep checks run for the
  ones found: `gh auth status`, `docker info`, `kubectl config current-context`, `tailscale status --json`. The map is
  built in the background at startup, rebuilt every 10 minutes and on `toolchain.refresh`; concurrent checks share one
  run. Windows' Microsoft Store `python.exe` shortcut is reported as missing, not broken.
- **Features.** Each feature declares `requires` and `optional` capabilities, plus `autoInstalls` for what it downloads
  itself on first use (Node runtimes, cloudflared), so those never show as blocked. A feature is `ready`, `degraded`
  (an optional capability is missing) or `unavailable`, with the fixes of what's missing.
- **Access.** `toolchain.get`/`refresh` need `VIEW_WORKSPACE`, or no sign-in at all over the local pipe
  (`allowLocal`), which only the daemon's OS user can open. That is what `selfhost tools` uses.
- **Not yet:** managed downloads beyond Node and cloudflared, re-probing when PATH changes, kube cluster reachability,
  and the test that fails when a feature uses a tool it didn't declare.
