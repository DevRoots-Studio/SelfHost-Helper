# ADR-0013: A separate supervisor process keeps native apps alive across daemon restarts

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The daemon is long-running and updated regularly. With the native driver, apps are child processes; if the daemon owns
them directly, every daemon update or crash kills users' apps. (Docker and Kubernetes already keep workloads alive
independently of the daemon.)

## Decision

The native driver delegates process ownership to a small, separate **supervisor** process (`selfhost-supervisor`):

- One supervisor per daemon installation. It is started by the daemon if not running and **outlives** daemon restarts.
- It spawns and holds app processes, applies OS process grouping (Windows Job Objects; Linux process groups + cgroups v2
  where available; macOS process groups), restarts crashed apps per policy, and writes app stdout/stderr **directly to log
  segment files** so no output is lost while the daemon is down.
- It owns ptys for interactive stdin.
- The daemon talks to it over a local IPC socket with a small, **versioned** protocol. On reconnect, the daemon
  reconciles: supervisor state is the source of truth for what is running.
- The supervisor is deliberately tiny and changes rarely. When a supervisor upgrade is required, the daemon announces
  it, and apps are restarted once in a controlled window.

## Consequences

- Daemon updates are invisible to running apps (the main reliability goal).
- Replaces v0's "zombie detection / process takeover" heuristics with an explicit owner.
- One more process and protocol to maintain and test (crash/reconnect tests in CI).

## Alternatives considered

- **Daemon owns processes; accept restarts on update** — simpler, but contradicts the reliability goal.
- **Use OS service managers per app (systemd units, launchd, Windows services)** — powerful but needs elevation and
  differs wildly per OS.
