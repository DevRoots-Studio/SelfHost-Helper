# ADR-0022: Client UI: TanStack Start (SPA mode) inside Electron

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The client is an installed Electron app (ADR-0003). TanStack Start was chosen for the UI. Its server features (SSR,
server functions) are not needed: the daemon is the backend, and the client has no server of its own.

## Decision

- **Shell:** Electron (keeps v0 know-how: tray, frameless window, updater).
- **UI:** TanStack Start built in **SPA mode** (static output), using TanStack Router (file-based, type-safe routes) and
  TanStack Query for server state (superseded by Effect atoms, ADR-0035). Loaded in the renderer through a custom `app://` protocol, not `file://`.
- **Styling:** Tailwind CSS v4 + Radix-based components (shadcn-style) in `packages/ui`.
- **Heavy widgets:** Monaco (editor), xterm.js (terminal) — kept from v0.
- **Security posture:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, strict CSP, a minimal typed
  preload bridge. All daemon traffic goes through the main process (see [04-client](../architecture/04-client.md)).

## Consequences

- Type-safe routing and data loading; one UI codebase that could later be hosted elsewhere.
- Start's SSR features are unused in V1; if that becomes a burden, the same code runs on TanStack Router alone.
