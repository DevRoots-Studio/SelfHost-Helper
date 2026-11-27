# ADR-0014: Local daemon runs as a per-user agent by default

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

On a desktop, users expect apps to keep running when the client window is closed and to come back after reboot. Real
system services need administrator rights, and v0 installs per-user without elevation (one-click NSIS).

## Decision

Three local modes, chosen in settings:

1. **Per-user background agent (default)** — no admin rights required, starts at login:
   - Windows: Task Scheduler task "at logon" for the current user.
   - macOS: launchd **user agent** (`~/Library/LaunchAgents`).
   - Linux: `systemd --user` unit (with lingering optional).
2. **Child of the client** — the client spawns the daemon and stops it when the client quits. For users who want nothing
   running in the background.
3. **System service (advanced, opt-in)** — Windows Service / launchd daemon / systemd system unit; requires elevation;
   runs without anyone logged in.

Servers use the standalone daemon distribution (install script, Docker image, packages) in system mode.

## Consequences

- The client installer bundles the daemon and registers the agent on first run.
- The client must handle "daemon not running / starting / outdated" states gracefully.
