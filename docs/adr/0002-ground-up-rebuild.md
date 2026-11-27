# ADR-0002: Rebuild V1 from zero instead of refactoring v0

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

v0 (≈23k lines of JavaScript) is a single Electron process: process spawning, persistence, git, search, LSP, tunnels,
runtime downloads, updates and tray all live in the Electron main process, and the React UI reaches them through one
~1,050-line IPC handler file. Services push events directly into `global.mainWindow`, so the engine cannot run without
a window, cannot run headless on a server, and cannot be controlled remotely. Projects are modelled as "a shell script in
a folder" (`script: "npm start"`), managed runtimes cover only Node and Python, and process control relies on a
Windows-only native addon. UX, performance and reliability are all below what the target audience (non-developers) needs.

## Decision

Build V1 from an empty branch (`v1`) with a new architecture, in TypeScript throughout. v0 code is **not** ported file by
file; it is used as a reference for behaviour and edge cases. Every v0 feature must exist in V1
(see [16-v0-feature-parity](../architecture/16-v0-feature-parity.md)), re-homed into the new architecture.

v0 is preserved on the `v0` branch and keeps receiving maintenance fixes for users who do not upgrade
(ADR-0017).

## Consequences

- **Positive:** clean module boundaries, headless/remote capability, typed contracts end to end, testability.
- **Negative:** a long period without user-visible progress; risk of losing hard-won v0 edge-case fixes (zombie
  detection, process takeover, log batching, path validation). Mitigation: the parity doc lists these explicitly.
- **Follow-ups:** v0 importer (ADR-0017).

## Alternatives considered

- **Incremental refactor of v0** — the coupling to `global.mainWindow` and Electron IPC runs through every service; extracting a daemon would touch nearly every file anyway, without the freedom to fix the data model.
- **Port to a different language/framework** — not the problem; the architecture is.
