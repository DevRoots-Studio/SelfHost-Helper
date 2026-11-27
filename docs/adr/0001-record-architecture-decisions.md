# ADR-0001: Record architecture decisions

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

V1 is a full rebuild with many interlocking decisions (topology, security, data, distribution). v0 accumulated decisions
implicitly in code, which made it hard to know which constraints were intentional.

## Decision

Significant decisions are recorded as ADRs in `docs/adr/`, using the template in `0000-template.md`. Architecture docs in
`docs/architecture/` describe the current design and link to the ADRs that justify it.

A decision is "significant" if it is hard to reverse, affects more than one package, affects security, or affects users'
data or running apps.

## Consequences

- New contributors can learn *why*, not just *what*.
- Changing a decision requires a superseding ADR — a small cost that forces the conversation to happen.
