# V1 status and roadmap

Where the V1 rebuild stands, what's left, and what to do next. **Living document:** update it in
the same PR as the work it describes. Last updated 2026-11-29.

The design itself is in the [architecture docs](architecture/) and [ADRs](adr/README.md). This
page only tracks progress against them.

---

## 1. Picking up on another machine

```sh
git clone https://github.com/DevRoots-Studio/SelfHost-Helper.git
cd SelfHost-Helper
git checkout v1                 # V1 lives on v1; main is still v0
corepack enable                 # pnpm version comes from package.json (packageManager)
pnpm install
pnpm run build                  # everything, through turbo
pnpm turbo run typecheck test   # all checks; CI also runs `pnpm lint` and `pnpm format:check`
```

Running it by hand:

```sh
pnpm --filter @selfhost/client start          # the desktop app; starts the local engine if needed
node apps/daemon/dist/main.js                 # or run the engine yourself; prints "listening on …"
node apps/cli/dist/main.js status             # the CLI (`selfhost`)
```

The app starts the built daemon with the system `node` (Electron's own Node can't load
`better-sqlite3`), detached, logging to `engine.log` in the app's logs folder. It stays running
after the app quits.

UI hot reload: `pnpm --filter @selfhost/client-ui dev`, then `pnpm --filter @selfhost/client dev`.

The useful environment variables are read in
[`apps/daemon/src/core/config.ts`](../apps/daemon/src/core/config.ts):

| Variable                   | What it does                                   |
| -------------------------- | ---------------------------------------------- |
| `SELFHOST_DATA_DIR`        | where the engine keeps its data                |
| `SELFHOST_DATABASE_URL`    | use Postgres instead of SQLite                 |
| `SELFHOST_LISTEN`          | the local pipe or socket address               |
| `SELFHOST_REMOTE_LISTEN`   | force remote access on, at an address and port |
| `SELFHOST_SECRET_KEY`      | the key for encrypted settings                 |
| `SELFHOST_SECRET_STORE`    | where that key is kept                         |
| `SELFHOST_SUPERVISOR_PIPE` | the supervisor's pipe (tests use their own)    |

The desktop app reads a few of its own:

| Variable                     | What it does                                                     |
| ---------------------------- | ---------------------------------------------------------------- |
| `SELFHOST_LOCAL_PIPE`        | where the app looks for the local engine                         |
| `SELFHOST_NO_ENGINE_START`   | `1`: don't start the engine when the app opens                   |
| `SELFHOST_DAEMON_NODE`       | the Node used to start the engine (default `node` on the `PATH`) |
| `SELFHOST_DAEMON_ENTRY`      | the engine's `main.js` (default: the monorepo build)             |
| `SELFHOST_REGISTER_PROTOCOL` | `1`: register this dev build as the `selfhost://` handler        |

With a custom `SELFHOST_LOCAL_PIPE`, the app only starts an engine if `SELFHOST_DATA_DIR` is set
too, so it never puts your real data behind a test pipe.

For a throwaway engine, set `SELFHOST_DATA_DIR`, `SELFHOST_LISTEN` and `SELFHOST_SUPERVISOR_PIPE`
to fresh values, like the walkthrough scripts do.

PR screenshots come from [`scripts/walkthroughs/`](../scripts/walkthroughs/README.md).
`full.mjs` there is a full pass over the app with PASS/FAIL checks; it passes on Linux (Fedora,
Wayland, Podman). These
scripts drive the real app; on a machine without Docker they use a stand-in `docker`.

### How we work

- **Branches:** off an up-to-date `v1`. One topic per PR, opened with `gh` against `v1`. Avoid
  stacked PRs.
- **PRs:** a detailed description, plus screenshots for anything visible. Wait for green CI on
  Windows, macOS and Ubuntu, then merge with a merge commit (`gh pr merge N --merge`). PRs are
  how we document changes. `v1` has no branch protection, so **read the check results before
  merging**: a red PR merges just as easily. Some failures only show on one OS; for example
  `kill()` sends SIGTERM on Unix, but terminates the process at once on Windows.
- **Screenshots:** stored on the orphan `pr-assets` branch, under `<topic>/<file>.png`, and linked
  as `https://raw.githubusercontent.com/DevRoots-Studio/SelfHost-Helper/pr-assets/<topic>/<file>.png`.
  To add some without checking that branch out, use git plumbing: a temporary
  `GIT_INDEX_FILE`, `read-tree` the branch tip, `hash-object -w` and `update-index` each file,
  `commit-tree -p <tip>`, then push to `refs/heads/pr-assets`. Mask the Windows user folder in
  screenshots (the scripts do).
- **Commits:** small [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat(daemon): …`, `fix(client-ui): …`), committed as the work goes. No AI or co-author
  attribution lines in commits or PRs.
- **Code layout:** no flat `src` folders. Group by concern, as in
  [01-repository-layout](architecture/01-repository-layout.md).
- **Dependencies:** pnpm enforces a minimum release age. Pick an older version rather than adding
  an exclusion. Don't swap frameworks without discussing it first.
- **Processes:** tests and scripts only stop processes they started themselves (by PID, never by
  name). Each uses its own pipes and data folders.
- **Windows git:** if `git fetch` fails on a broken local ref, use
  `GIT_REF_PARANOIA=0 git fetch origin +refs/heads/v1:refs/remotes/origin/v1`.

---

## 2. What's done

Everything below is merged into `v1`, with tests. "UI" means it's reachable in the desktop app,
not only through the API or CLI.

### Foundation

- **Monorepo** (ADR-0005), using pnpm and turbo:
  - apps: `daemon`, `supervisor`, `client` (Electron), `client-ui` (TanStack SPA), `cli`
  - packages: `contracts`, `domain`, `db`, `client-sdk`, `plugin-sdk`, `supervisor-protocol`,
    `config`
  - plugins: detectors and drivers
- **CI** on Windows, macOS and Ubuntu (ADR-0019): lint, format, build, typecheck and tests. The
  Docker driver also runs a real-Docker test on Ubuntu.
- **Daemon** (ADR-0006): NestJS with Fastify and oRPC, and a deny-by-default access gate on every
  procedure (ADR-0009). By default it listens only on a per-user pipe or socket (owner-only from
  the moment it exists, without changing the process umask).
- **Database** (ADR-0007): SQLite or Postgres through Drizzle, with migrations for both and a
  schema parity test. UUIDv7 ids (ADR-0024).
- **Event bus and durable job queue** (ADR-0023): leases, retries, and recovery after a restart.
  Deployments run as jobs.
- **Secrets:** encrypted at rest, with the key in the OS keychain, the environment or a file.

### Identity and team (ADR-0008, ADR-0009)

- Owner setup code (`selfhost pair`) and device pairing. Rotating refresh tokens with reuse
  detection; in-memory access tokens with instant revocation.
- Roles (Admin, Developer, Operator, Viewer, plus custom ones) with bitwise permissions and
  hierarchy rules. Also members, invites, devices and the audit log.
- **UI:** settings pages for members, roles (role editor), devices and activity.

### Apps (projects, services, deployments)

- **Detection** (09): Node.js (package managers, frameworks) and static sites.
- **Managed Node runtimes**, downloaded on demand.
- **Deployments** follow a state machine. The supervisor (ADR-0013) spawns, restarts and stops
  process trees, with crash-loop backoff and rotating NDJSON log segments. Host ports are
  allocated automatically. Apps set to start with the computer come back after a crash or reboot.
- **Native and Docker drivers** (ADR-0012): each app can run on the computer or in a container.
  The Docker driver builds images from driver-agnostic plans, and handles statuses, log following
  and container stats. It works with Docker and with Podman's `docker` command. **CPU and memory limits** (ADR-0030) work in Docker only.
- **Workbench** (ADR-0036): browse and edit files in the app folder, a console that runs commands
  there (with colors), CPU and memory stats per process tree or container, and Cloudflare tunnels
  (quick or named).
- **UI:**
  - guided Add app dialog
  - app pages with Overview (live CPU and memory), Console, Code (CodeMirror, VS Code shortcuts,
    quick open) and Tunnel tabs
  - app settings dialog: name, color, icon, how it runs, restart policy, start with the computer,
    native or Docker, limits
  - sidebar groups

### Toolchain (ADR-0015)

- Finds host tools safely: Node, pnpm, npm, Git, gh, Docker, cloudflared, kubectl, ripgrep, …
- Builds a capability map, turns it into feature states (ready, degraded, unavailable), and
  suggests fixes. Rechecked in the background.
- **CLI:** `selfhost tools`. **UI:** Settings → Engine → Tools, with fixes and "Check again". The
  app settings disable Docker when it's unavailable.

### Remote access (ADR-0010, ADR-0020)

- Off by default, controlled by the owner. HTTPS with a self-signed identity that clients pin by
  public key. No relay.
- Invite links (`selfhost://join?code&address&fingerprint`) carry the address and the key to trust.
- The desktop app joins a workspace on another computer with a pinned connection, and remembers
  it across restarts.
- **UI:**
  - Settings → Engine → Remote access: on/off, address and port, status, fingerprint
  - invites come as a link to copy, with an optional address override
  - "Join a workspace" on the start screen
  - clicking a `selfhost://join` link opens the app on the Join form, filled in (also when the app
    is already open). Packaged builds register the link type; in development set
    `SELFHOST_REGISTER_PROTOCOL=1`
  - a clear page for members without a role

### Desktop app (04-client, ADR-0022, ADR-0029, ADR-0035)

- Electron shell with a single-instance lock, a frameless window and a strict CSP (hashed inline
  scripts, fonts as files).
- The main-process **connection broker** owns every connection and token. Tokens are encrypted
  with the OS keychain and refreshed single-flight. The renderer talks to the broker over a
  MessagePort.
- Several workspaces with a switcher.
- **Starts the local engine** (ADR-0014) when the app opens, unless the device only uses remote
  workspaces. The start screen, and a local workspace whose engine is stopped, have a "Start the
  engine" button and show why a start failed (the end of the engine's log). The engine runs
  detached, so apps keep running after the app quits. On macOS and Linux it starts with only
  stdin, stdout and stderr open, so it never holds on to Electron's files and sockets.
  Registering it as a per-user agent that starts at login is part of packaging.
- **Live updates:** the broker relays each connection's event stream and reconnects on its own.
  Pages reload what an event touches, with polling as a fallback. The daemon closes open
  connections on shutdown, so connected apps never block SIGTERM.
- UI kit on Base UI. Atom state layer that only publishes on change. React Compiler. Theme engine
  (presets, custom themes, contrast, fonts). Searchable settings.

---

## 3. What's left

Roughly in the order I'd do it. Each item names the doc or ADR that already describes it.

### Next up (small, finishes what's there)

1. **Pending invites in the UI:** list them with who made them and when they expire, plus a
   revoke button. The API exists (`invites.list` / `invites.revoke`).
2. **Name remote workspaces.** A joined workspace is labelled with the engine's address (for
   example `127.0.0.1`). Use the workspace name from the engine, and let people rename it locally.
3. **"Exited with code 1" when stopping a native app on Windows.** Stopping kills the process
   tree, and the status shows it as a crash. The supervisor should record a stop it asked for as
   "Stopped".
4. **Fewer polls now that events exist.** Slow the idle intervals (app list 4 s, deployments 5 s)
   while the stream is connected. Add events for members, roles and tunnels so those pages go
   live too.
5. **Sidebar groups live in the browser's storage.** The parity doc (16) says they belong to the
   workspace on the daemon, so every member and device sees the same groups.

### Core features still missing

6. **More languages:** detectors and managed runtimes for Python, Go, Java, .NET, Ruby, PHP and
   Rust (09-detection-pipeline, 16 "managed runtimes"). The plugin seams exist (ADR-0011).
7. **Git** (16): status, diff, stage, commit, push, pull, branches, clone. Then apps from a Git
   URL. The toolchain already reports Git and gh.
8. **Push-to-deploy** (ADR-0034): webhook or polling, then build and deploy.
9. **Domains and HTTPS for apps** through Caddy (ADR-0025).
10. **One-click databases** (Postgres, MySQL, Redis…), Docker only (ADR-0027).
11. **Logs:** compressed segments and retention (ADR-0028), search, and download.
12. **Metrics history** (12-observability): charts over time, not just the live numbers. Health
    checks and alerts. Notifications in the app and on external channels.
13. **Backups and restore** (16): workspace config, app data, and a v0 importer.
14. **Search in files** with managed ripgrep (16). **LSP** in the code editor (16): language
    servers run on the engine's computer.
15. **Docker extras:** prune old images, build-time environment variables (build args), and a
    registry login.
16. **Kubernetes driver** (ADR-0012, 08). The capability map already has `kubectl`.

### Shipping

17. **Packaging** (ADR-0032, 13):
    - client installers with the daemon bundled, declaring the `selfhost://` link type (Linux
      `.desktop` `x-scheme-handler/selfhost`, macOS `CFBundleURLTypes`, Windows registry)
    - running the daemon as a background agent or service
    - integrity checks
    - unsigned distribution (ADR-0018), including the macOS flow
18. **Auto-update** of the client and daemon (16).
19. **v0 → V1 bridge release** (ADR-0017): import v0 projects and settings.
20. **Onboarding and sample apps** (ADR-0021, ADR-0033, 15-onboarding-ux).
21. **Tray** with live controls for every workspace (16). Start minimized and launch at login.
22. **Product analytics**, opt-in through PostHog (ADR-0016).

---

## 4. Suggestions

Things I noticed along the way that aren't in any doc yet.

- **A UI end-to-end suite in CI.** The walkthrough scripts already drive Electron reliably. A
  trimmed version (add an app, run it, open settings) on the Ubuntu runner under `xvfb` would
  catch UI regressions that unit tests miss. Two real bugs this session showed up only in the
  real app: the font CSP, and the page that failed for a member without a role.
- **A small typed event helper** for the UI (`onEvent("deployment.state_changed", …)`) so pages
  can react to an event without editing the central map in `live-events.ts`.
- **Error copy review.** Most errors now say what happened and what to do. A pass over
  `ORPCError` messages in the daemon would make the rest consistent.
- **Remote access over Tailscale:** detect a Tailscale address and offer it as the invite address.
  For people helping friends, it's the easiest way past NAT without a relay.
- **Rate limiting on invite redeem and pairing** for engines with remote access on. Codes are
  short-lived and single-use, but an exposed port invites guessing.
- **Record a decision for limits on native apps:** today they're Docker only (ADR-0030). Job
  Objects on Windows and cgroups on Linux could cover native apps later, but that isn't decided.
- **Keep this page current:** tick items off in the PR that does them.
