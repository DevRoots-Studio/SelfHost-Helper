# SelfHost Helper — V1

> **Status: design phase.** This branch (`v1`) is the ground-up rebuild of SelfHost Helper.
> The previous app (v0.x) lives on the [`v0`](../../tree/v0) branch and is still maintained for existing users.

SelfHost Helper lets **non-developers self-host apps written in any language** — on their own PC or on a server — without
learning terminals, process managers, Docker, or reverse proxies. Point it at a folder or a Git link; it figures out
what the app is, installs what it needs, runs it, keeps it alive, and helps you put it on the internet.

## What V1 is

- A **daemon** (the engine) that runs on your PC or on a server and hosts many projects.
- A **client** (an installed desktop app) that connects to one or many daemons — local or remote — and lets you switch between them.
- Each daemon is a **workspace** owned by a team: one owner, members, custom roles.

## Where to read next

| You want to…                        | Read                                                                                   |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| Understand the big picture          | [docs/architecture/00-overview.md](docs/architecture/00-overview.md)                   |
| See _why_ a decision was made       | [docs/adr/](docs/adr/README.md)                                                        |
| Find where a v0 feature lives in V1 | [docs/architecture/16-v0-feature-parity.md](docs/architecture/16-v0-feature-parity.md) |
| See what's still undecided          | [docs/architecture/open-questions.md](docs/architecture/open-questions.md)             |

## License

[PolyForm Shield 1.0.0](LICENSE.md) — free to use and modify, including commercially, but not to build a competing product (ADR-0031). SelfHost Helper V1 is source-available. The `v0` branch remains ISC.
