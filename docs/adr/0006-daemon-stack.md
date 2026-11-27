# ADR-0006: Daemon stack: Node 22+, NestJS, oRPC

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The daemon needs: a long-running server with many cohesive subsystems, dependency injection for testability, native
modules (`node-pty`, process control addons), mature Docker and Kubernetes client libraries, and end-to-end type safety
with the client.

## Decision

- **Runtime:** Node.js 22 LTS or newer.
- **Framework:** **NestJS** (with the Fastify adapter) for modules, DI, lifecycle hooks and guards.
- **API contracts:** **oRPC**, contract-first. Contracts (Zod schemas + procedure definitions) live in
  `packages/contracts`; the daemon implements them inside NestJS; the client consumes them with a typed client.
- **Validation:** Zod at every boundary (API input, config, plugin output, importer input).

## Consequences

- **Positive:** NestJS gives a consistent module structure for ~25 subsystems; oRPC gives typed calls and typed streams
  without codegen; Node gives the best native-module and SDK compatibility on all three OSs.
- **Negative:** NestJS adds weight and decorator-based patterns; we keep business logic in plain classes/functions so it
  is not tied to Nest. Startup time must be watched on low-end machines.

## Alternatives considered

- **Bun** — faster startup, but weaker native-module (`node-pty`, N-API addons) and Windows reliability.
- **Hono / Fastify alone** — lighter, but we would rebuild DI and module structure by hand.
- **tRPC** — similar ergonomics; oRPC chosen for contract-first design and OpenAPI output.
