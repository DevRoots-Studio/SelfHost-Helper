[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/DevRoots-Studio/SelfHost-Helper)

# SelfHost Helper — V1

> **Status: in development, not released yet.** This branch (`v1`) is the ground-up rebuild of SelfHost Helper. See [what is done and what is next](docs/status.md).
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
| See what is done and what is next   | [docs/status.md](docs/status.md)                                                       |
| Understand the big picture          | [docs/architecture/00-overview.md](docs/architecture/00-overview.md)                   |
| See _why_ a decision was made       | [docs/adr/](docs/adr/README.md)                                                        |
| Find where a v0 feature lives in V1 | [docs/architecture/16-v0-feature-parity.md](docs/architecture/16-v0-feature-parity.md) |
| See what's still undecided          | [docs/architecture/open-questions.md](docs/architecture/open-questions.md)             |

## Development

Requirements: Node.js 22.12+ (24 recommended, see `.node-version`) and pnpm (pinned in `package.json`; `corepack enable`).

```sh
pnpm install
pnpm build            # build every package (Turborepo, cached)
pnpm test             # unit + integration tests
pnpm typecheck
pnpm lint
pnpm format           # prettier --write
```

Run the pieces locally:

```sh
pnpm --filter @selfhost/daemon start      # daemon on this user's named pipe / unix socket
node apps/cli/dist/main.js status         # ask the local daemon who it is
pnpm --filter @selfhost/client start      # Electron client (build @selfhost/client-ui first)
```

If the Electron binary is missing after install (pnpm may skip its download script), run
`node apps/client/node_modules/electron/install.js` once.

Set `SELFHOST_LISTEN=tcp:7420` to expose the daemon on `127.0.0.1:7420` for debugging (development only).

| Path                           | What it is                                                      |
| ------------------------------ | --------------------------------------------------------------- |
| `apps/daemon`                  | The engine — NestJS + Fastify, oRPC contract implementation     |
| `apps/supervisor`              | Keeps native app processes alive across daemon restarts         |
| `apps/cli`                     | The `selfhost` command                                          |
| `apps/client`                  | Electron shell (main process owns daemon connections)           |
| `apps/client-ui`               | TanStack Start SPA rendered inside the client                   |
| `packages/contracts`           | API contracts, permission registry, shared constants (no I/O)   |
| `packages/domain`              | Pure domain logic (permissions math, plans)                     |
| `packages/plugin-sdk`          | Detector / Driver / Provider interfaces                         |
| `packages/supervisor-protocol` | Versioned daemon ⇄ supervisor messages                          |
| `packages/client-sdk`          | Typed daemon client (+ `/node` pipe transport)                  |
| `packages/config`              | Shared tsconfig and ESLint config (incl. dependency boundaries) |

Commits follow [Conventional Commits](https://www.conventionalcommits.org/); user-facing changes need a changeset
(`pnpm changeset`).

## License

[PolyForm Shield 1.0.0](LICENSE.md) — free to use and modify, including commercially, but not to build a competing product (ADR-0031). SelfHost Helper V1 is source-available. The `v0` branch remains ISC.
