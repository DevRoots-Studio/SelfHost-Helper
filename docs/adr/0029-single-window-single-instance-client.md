# ADR-0029: Single-window, single-instance client

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The client connects to several daemons at once. Multiple windows or multiple client processes would mean duplicated
connections, duplicated streams, conflicting credential refreshes (refresh-token rotation + reuse detection would revoke
the device — ADR-0008), and confusing state.

## Decision

- **Single instance:** the client takes an OS-level single-instance lock (`app.requestSingleInstanceLock()`). Launching
  it again focuses the existing window and forwards arguments (e.g. an invite deep link `selfhost://invite/...`).
- **Single window:** one main window; switching between daemons/workspaces is instant within it (per-daemon query caches,
  connections kept alive in the main process).
- The main process is the only place that refreshes tokens, so refresh-token rotation is never raced.
- Closing the window hides to tray (as in v0); quitting is explicit.

## Consequences

- No side-by-side daemon views in V1 (could be added later as split panes inside the one window).
- Deep links and "open with" are always handled by the running instance.
