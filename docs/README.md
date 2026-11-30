# SelfHost Helper V1 — Documentation

Three kinds of documents live here:

- **[Architecture docs](architecture/)** describe _how the system is_ (and is meant to be). They are living documents and are edited as the design evolves.
- **[Design rules](design/)** say how the interface is built: [app tabs](design/app-tabs/README.md) and [tab contents](design/tab-contents/README.md) (each a review, the rules and standalone examples).
- **[ADRs](adr/README.md)** (Architecture Decision Records) record _why_ a significant decision was made. They are append-only: a decision that changes gets a **new** ADR that supersedes the old one.

**Start here:** [V1 status and roadmap](status.md): what is done, what is left, how to pick the work up.

## Architecture docs

| #   | Document                                                                | Covers                                                     |
| --- | ----------------------------------------------------------------------- | ---------------------------------------------------------- |
| 00  | [Overview](architecture/00-overview.md)                                 | Goals, non-goals, glossary, system context and containers  |
| 01  | [Repository layout](architecture/01-repository-layout.md)               | Monorepo structure, packages, dependency rules             |
| 02  | [Domain model](architecture/02-domain-model.md)                         | Workspace, Project, Service, Deployment, …                 |
| 03  | [Daemon](architecture/03-daemon.md)                                     | NestJS modules, internal layering, events, jobs            |
| 04  | [Client](architecture/04-client.md)                                     | Electron + TanStack Start, connection broker, multi-daemon |
| 05  | [API & transport](architecture/05-api-and-transport.md)                 | oRPC contracts, streams, versioning                        |
| 06  | [Security](architecture/06-security.md)                                 | Threat model, pairing, TLS, secrets, hardening             |
| 07  | [Identity & permissions](architecture/07-identity-and-permissions.md)   | Users, teams, roles, bitwise permissions                   |
| 08  | [Execution & supervision](architecture/08-execution-and-supervision.md) | Drivers (native/Docker/K8s), supervisor process            |
| 09  | [Detection pipeline](architecture/09-detection-pipeline.md)             | How "any language" works                                   |
| 10  | [Toolchain](architecture/10-toolchain.md)                               | Host tool discovery, capability map, graceful degradation  |
| 11  | [Data & persistence](architecture/11-data-and-persistence.md)           | Drizzle, SQLite + Postgres, migrations                     |
| 12  | [Observability](architecture/12-observability.md)                       | Logs, metrics, health, exporters, PostHog                  |
| 13  | [Distribution & upgrades](architecture/13-distribution-and-upgrades.md) | Installers, daemon modes, v0 → v1                          |
| 14  | [CI/CD](architecture/14-ci-cd.md)                                       | Our own pipeline                                           |
| 15  | [Onboarding & UX](architecture/15-onboarding-ux.md)                     | Teaching non-developers, sample apps                       |
| 16  | [v0 feature parity](architecture/16-v0-feature-parity.md)               | Every v0 feature → its V1 home                             |
| —   | [Open questions](architecture/open-questions.md)                        | Things not decided yet                                     |

## Conventions

- Diagrams use [Mermaid](https://mermaid.js.org/) so they render on GitHub and stay diffable.
- "**MUST / SHOULD / MAY**" are used in the RFC 2119 sense where precision matters.
- When an architecture doc depends on a decision, it links the ADR: e.g. _(ADR-0009)_.
