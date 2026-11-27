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
