[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/DevRoots-Studio/SelfHost-Helper)

# SelfHost Helper

**Run your apps on your own computer, keep them running, and share them, without becoming a sysadmin first.**

Point SelfHost Helper at a folder or a Git link. It works out what the app is, downloads what it needs, runs it, brings it back when it crashes, and helps you put it on the internet. No terminals, process managers, Dockerfiles or reverse proxies to learn.

**[Download the latest release](https://github.com/DevRoots-Studio/SelfHost-Helper/releases/latest)** for Windows, macOS or Linux.

![An app's Overview: live CPU and memory, its setup, and its console](https://raw.githubusercontent.com/DevRoots-Studio/SelfHost-Helper/pr-assets/tab-rules-rest/overview-stop-app.png)

## What it does

- **Runs almost anything.** It recognises Node.js, Python, Go, Java, .NET, Ruby, PHP, Rust and static sites, with their common frameworks. Each app gets the runtime it asks for, downloaded for it, so nothing needs installing on your computer first.
- **Runs the rest too.** For a game server, a bot or your own tool, you say what it needs and how to start it.
- **Keeps apps running.** It restarts them when they crash, starts them again when the computer does, and keeps running when you close the window.
- **Puts them online.** Use your own domain with automatic HTTPS, or a Cloudflare tunnel when you can't open ports.
- **Keeps them up to date.** Deploy on every push (GitHub, GitLab, Gitea, Forgejo, Bitbucket) or on a schedule.
- **Adds databases in one click.** PostgreSQL, MySQL, MariaDB, Redis or MongoDB, connected to your app for you.
- **Puts your whole app in one window.** Live CPU and memory with history, the console, a code editor with search, Git, and every deployment with its errors in plain words.
- **Works with your team.** Invite people with a link, give them a role, and see what changed in the activity log. Reach a workspace on another computer directly, with no relay in between.
- **Backs it all up.** Save every app's settings and secrets in one passphrase-sealed file, and restore it anywhere.

| First run                                                                                                                                                      | Anything it doesn't recognise                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![The first-run guide: pick an example app to host](https://raw.githubusercontent.com/DevRoots-Studio/SelfHost-Helper/pr-assets/onboarding/02b-guide-pick.png) | ![Setting up an app by hand: what it needs, and its commands](https://raw.githubusercontent.com/DevRoots-Studio/SelfHost-Helper/pr-assets/hand-written-apps/06k-custom-form.png) |

## Install

| System                         | Download                                                   |
| ------------------------------ | ---------------------------------------------------------- |
| Windows 10/11 (x64)            | `SelfHost-Helper-<version>-win-x64.exe`                    |
| macOS (Apple Silicon or Intel) | `SelfHost-Helper-<version>-mac-arm64.dmg` / `-mac-x64.dmg` |
| Linux (x64)                    | `.AppImage`, `.deb` or `.rpm`                              |

All of them are on the [latest release](https://github.com/DevRoots-Studio/SelfHost-Helper/releases/latest), with a `SHA256SUMS.txt`.

**On Android** you can look after a workspace from your phone: the app joins with an invite link, like any other device. It isn't part of releases yet; [docs/status.md](docs/status.md) says how to build it.

The installers aren't code-signed yet, so the first launch shows a warning:

- **Windows:** "Windows protected your PC" → **More info** → **Run anyway**.
- **macOS:** open **System Settings → Privacy & Security** and click **Open Anyway**.

Windows and AppImage installs update themselves. The others tell you when a new version is out.

**The engine** (the part that keeps your apps running) installs apart from the app: the app offers to install it on first run, and keeps it up to date. On a server, or to install it yourself, download `selfhost-<version>-<system>` from the same release and run `selfhost install` (on Windows, double-click it). It starts when you log in, needs no administrator, and `selfhost uninstall` removes it while your apps' data stays.

**Coming from v0?** Update v0 to 0.41 and it offers the new version. It backs up your data first, and you can also choose to stay on v0. After the upgrade, your v0 apps come along. v0 itself lives on the [`v0`](../../tree/v0) branch.

## How it's built

- **The engine** runs on your computer (or a server) and hosts your apps. It keeps running when the app is closed.
- **The desktop app** connects to one engine or many, local or remote, and switches between them.
- **The CLI (`selfhost`)** is a full command-line and terminal-dashboard (`selfhost ui`) alternative to the desktop app, bundled right inside the single-file engine.
- **Each engine is a workspace**, owned by one person and shared with a team through roles.

| You want to…                      | Read                                                                                   |
| --------------------------------- | -------------------------------------------------------------------------------------- |
| See what's done and what's next   | [docs/status.md](docs/status.md)                                                       |
| Understand the big picture        | [docs/architecture/00-overview.md](docs/architecture/00-overview.md)                   |
| See _why_ a decision was made     | [docs/adr/](docs/adr/README.md)                                                        |
| Find where a v0 feature lives now | [docs/architecture/16-v0-feature-parity.md](docs/architecture/16-v0-feature-parity.md) |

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
| `apps/landing-simple`          | The public landing page (TanStack Start, prerendered, Vercel)   |
| `apps/landing`                 | Its big, animated version, published at `/show`                 |
| `packages/contracts`           | API contracts, permission registry, shared constants (no I/O)   |
| `packages/domain`              | Pure domain logic (permissions math, plans)                     |
| `packages/plugin-sdk`          | Detector / Driver / Provider interfaces                         |
| `packages/supervisor-protocol` | Versioned daemon ⇄ supervisor messages                          |
| `packages/client-sdk`          | Typed daemon client (+ `/node` pipe transport)                  |
| `packages/config`              | Shared tsconfig and ESLint config (incl. dependency boundaries) |

How we work (branches, PRs, CI, releases) is in [docs/status.md](docs/status.md#how-we-work).

## License

[PolyForm Shield 1.0.0](LICENSE.md) — free to use and modify, including commercially, but not to build a competing product (ADR-0031). SelfHost Helper is source-available. The `v0` branch remains ISC.
