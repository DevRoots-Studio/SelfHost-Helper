# ADR-0011: Detectors, drivers and providers as built-in plugins

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

"Any language, any framework, any runtime target" means the set of supported stacks, runtimes and integrations will keep
growing. The core must not change every time a language or integration is added.

## Decision

Three plugin interfaces, defined in `packages/plugin-sdk`:

- **Detector** — inspects a source tree and returns a typed **build/run plan** (or "not mine"). One per ecosystem
  (Node/npm/pnpm/bun, Python, Java, .NET, Go, PHP, Ruby, Rust, static sites, Dockerfile, Compose, …).
- **Driver** — executes a plan: `prepare / build / start / stop / restart / logs / stats / exec / status`. (ADR-0012)
- **Provider** — integrations that expose or connect apps: tunnels, domains/TLS, git hosts, notifications, exporters.

In V1 **all plugins are built into the daemon** (`plugins/*` packages registered as NestJS modules). There is no
third-party plugin installation, sandboxing or marketplace.

The core depends only on the interfaces; it never imports a specific plugin. Plugins declare their capability
requirements (ADR-0015) and their configuration schema (Zod).

## Consequences

- Adding a language = adding a detector package and tests; no core change.
- Opening plugins to third parties later is a packaging + sandboxing project, not a redesign.
- Plugin API is internal in V1, so it can still change freely.
