# ADR-0005: TypeScript monorepo with pnpm workspaces + Turborepo

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Client and daemon must share API contracts, permission definitions and domain types exactly. Separate repos would make
contract drift likely and atomic changes impossible.

## Decision

- One repository, **pnpm workspaces**, **Turborepo** for task orchestration and caching.
- **TypeScript strict mode** everywhere; no plain JavaScript source.
- Layout: `apps/*` (deployables), `packages/*` (shared libraries), `plugins/*` (built-in detectors/drivers/providers).
  See [01-repository-layout](../architecture/01-repository-layout.md).
- Dependency direction is enforced by lint rules (e.g. `apps/client` may not import `apps/daemon`).

## Consequences

- One PR can change a contract and both sides.
- CI only rebuilds/tests affected packages.
- Requires discipline on package boundaries; enforced by tooling, not convention.

## Alternatives considered

- **npm workspaces** — slower, weaker workspace protocol, no strict hoisting control.
- **Nx** — more powerful, but heavier than we need.
