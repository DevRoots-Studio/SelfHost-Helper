# V1 status and roadmap

Where the V1 rebuild stands, what's left, and what to do next. **Living document:** update it in
the same PR as the work it describes. Last updated 2026-12-31.

The design itself is in the [architecture docs](architecture/) and [ADRs](adr/README.md). This
page only tracks progress against them.

---

## 1. Picking up on another machine

```sh
git clone https://github.com/DevRoots-Studio/SelfHost-Helper.git   # main is V1; v0 is on `v0`
cd SelfHost-Helper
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
| `SELFHOST_NO_LOGIN_AGENT`    | `1`: don't register the engine to start at login (ADR-0055)      |

With a custom `SELFHOST_LOCAL_PIPE`, the app only starts an engine if `SELFHOST_DATA_DIR` is set
too, so it never puts your real data behind a test pipe.

For a throwaway engine, set `SELFHOST_DATA_DIR`, `SELFHOST_LISTEN` and `SELFHOST_SUPERVISOR_PIPE`
to fresh values, like the walkthrough scripts do.

PR screenshots and GIFs come from [`scripts/walkthroughs/`](../scripts/walkthroughs/README.md).
`full.mjs` there is a full pass over the app with PASS/FAIL checks; it passes on Linux (Fedora,
Wayland, Podman). These
scripts drive the real app; on a machine without Docker they use a stand-in `docker`.

### How we work

- **Branches:** `main` is V1 (it was `v1` until 8 Dec 2026), and v0 lives on `v0`. Work off an
  up-to-date `main`, one topic per PR, opened with `gh` against `main`. Avoid stacked PRs.
- **PRs:** a detailed description, plus screenshots for anything visible, and a GIF of the flow
  when a PR adds or changes UI (`full.mjs` records them with `app.record()`). Wait for green CI on
  Windows, macOS and Ubuntu, then merge with a merge commit (`gh pr merge N --merge`). PRs are
  how we document changes. `main` has no branch protection, so **read the check results before
  merging**: a red PR merges just as easily. Some failures only show on one OS; for example
  `kill()` sends SIGTERM on Unix, but terminates the process at once on Windows.
- **Screenshots and GIFs:** stored on the orphan `pr-assets` branch, under `<topic>/<file>.png`
  (or `.gif`), and linked as
  `https://raw.githubusercontent.com/DevRoots-Studio/SelfHost-Helper/pr-assets/<topic>/<file>.png`.
  To add some without checking that branch out, use git plumbing: a temporary
  `GIT_INDEX_FILE`, `read-tree` the branch tip, `hash-object -w` and `update-index` each file,
  `commit-tree -p <tip>`, then push to `refs/heads/pr-assets`. Mask the Windows user folder in
  screenshots (the scripts do).
- **Commits:** small [Conventional Commits](https://www.conventionalcommits.org/)
  (`feat(daemon): …`, `fix(client-ui): …`), committed as the work goes. No AI or co-author
  attribution lines in commits or PRs.
- **Code layout:** no flat `src` folders. Group by concern, as in
  [01-repository-layout](architecture/01-repository-layout.md).
- **Library APIs:** check the current docs (Context7) before using a library API. Nothing
  deprecated: a deprecation warning counts as a bug.
- **Dependencies:** pnpm enforces a minimum release age (its default, one day). Pick an older
  version rather than adding an exclusion. Pin exact versions. Every package declares its own
  `@types/node` (the Node major in `.node-version`), so editors type-check files outside a
  tsconfig, like `vite.config.ts`, the same as `tsc`. Don't swap frameworks without discussing it
  first.
- **Processes:** tests and scripts only stop processes they started themselves (by PID, never by
  name). Each uses its own pipes and data folders. Tests that start real processes set their own
  timeout; vitest's 5 s default is too short on a busy CI runner.
- **Background promises:** a promise nobody awaits (`void x.then(…)`) needs a rejection
  handler. In the engine an unhandled rejection stops the whole process, with every app's
  deployment in it.
- **Windows git:** if `git fetch` fails on a broken local ref, use
  `GIT_REF_PARANOIA=0 git fetch origin +refs/heads/main:refs/remotes/origin/main`.

---

## 2. What's done

Everything below is merged into `main`, with tests. "UI" means it's reachable in the desktop app,
not only through the API or CLI.

### Foundation

- **Monorepo** (ADR-0005), using pnpm and turbo:
  - apps: `daemon`, `supervisor`, `client` (Electron), `client-ui` (TanStack SPA), `cli`, and
    `engine`, which compiles the daemon, supervisor and CLI into one executable (ADR-0059)
  - packages: `contracts`, `domain`, `db`, `client-sdk`, `plugin-sdk`, `supervisor-protocol`,
    `config`
  - plugins: detectors and drivers
- **CI** on Windows, macOS and Ubuntu (ADR-0019): lint, format, build, typecheck and tests. The
  Docker driver also runs a real-Docker test on Ubuntu. Only what a change can break runs
  (docs/architecture/14-ci-cd.md): docs-only PRs are only linted, untouched packages replay from
  Turborepo's cache, and the downloading tests (`SELFHOST_NETWORK_TESTS`) run on PRs that touch
  what they test, on `main` and weekly. Workflow actions are on their current major versions
  (checkout 7, pnpm/action-setup 6, setup-node 7, cache 6, upload-artifact 7,
  download-artifact 8); bump them when a run prints a deprecation warning.
- **Daemon** (ADR-0006): NestJS with Fastify and oRPC, and a deny-by-default access gate on every
  procedure (ADR-0009). By default it listens only on a per-user pipe or socket (owner-only from
  the moment it exists, without changing the process umask). Its data directory is created for
  its user only (`0700`) and tightened at startup if others could read it; the app's `engine.log`
  is `0600`, since it can hold the owner setup code.
- **Windows pipe names can't be guessed** (ADR-0054): the engine's and supervisor's named pipes
  end with a per-user secret kept in `%LOCALAPPDATA%`, so another account on the computer can't
  create them first and receive the app's token or app secrets.
- **Wrong setup and invite codes over the network are limited:** 10 per address in 10 minutes,
  then `TOO_MANY_REQUESTS` until the window passes. Only failures count. The address comes from
  the socket; only for the engine's own Cloudflare Tunnel does it come from `CF-Connecting-IP`
  (ADR-0060). Token refresh isn't limited: refresh tokens can't be guessed.
- **Database** (ADR-0007): SQLite or Postgres through Drizzle, with migrations for both and a
  schema parity test. UUIDv7 ids (ADR-0024).
- **Event bus and durable job queue** (ADR-0023): leases, retries, and recovery after a restart.
  Deployments run as jobs.
- **Secrets:** encrypted at rest, with the key in the OS keychain, the environment or a file.

### Identity and team (ADR-0008, ADR-0009)

- Owner setup code (`selfhost pair`) and device pairing. Rotating refresh tokens with reuse
  detection that forgives an answer lost on the way (ADR-0008); in-memory access tokens with instant revocation. On the engine's own computer the
  app signs the owner in again by itself when the keychain lost its token (ADR-0039).
- Roles (Admin, Developer, Operator, Viewer, plus custom ones) with bitwise permissions and
  hierarchy rules. Also members, invites, devices and the audit log.
- **UI:** settings pages for members, roles (role editor), devices and activity.

### Apps (projects, services, deployments)

- **Detection** (09): Node.js (package managers, frameworks), Python (uv.lock, requirements.txt,
  pyproject.toml; Django, FastAPI, Flask, Streamlit), Go (go.mod; Gin, Echo, Fiber, chi), Java
  (Maven and Gradle; Spring Boot, Quarkus), .NET (ASP.NET Core and console apps), Ruby
  (Bundler; Rails, Sinatra and other Rack apps, Jekyll), PHP (Composer; Laravel, Symfony, Slim,
  plain sites), Rust (cargo; Axum, Actix Web, Rocket …) and static sites.
- **Anything else is set up by hand** (ADR-0049): when nothing is recognised, Add app asks what
  the app needs (a managed runtime at a version, or none), its install, build and start commands,
  what it answers on (HTTP, another TCP server such as a game server, or nothing) and how long it
  may take to start (`plan.startTimeoutSeconds`). A found plan can be changed the same way, and
  all of it stays editable in app settings → Commands. `full.mjs` sets up a TCP game server this
  way, launches it, reads its greeting and changes it in settings.
- **Managed runtimes**, downloaded on demand: Node, Python through a managed uv, Go, Java
  (a Temurin JDK with Maven or Gradle), .NET (the SDK), Ruby (a pinned build), PHP (with Composer) and Rust (a rustup toolchain). Each Python app gets its own `.venv` in its folder
  (ADR-0037); Go apps are built into `.selfhost/bin` with modules cached in the engine's data
  folder (ADR-0038); Maven and Gradle run at the wrapper's version, started with `java`
  (ADR-0040); .NET apps are published to `.selfhost/publish` with NuGet's packages in the data
  folder (ADR-0041); Ruby apps get their gems in `vendor/bundle` (ADR-0043); PHP apps
  run on PHP's built-in server with Composer's packages in `vendor` (ADR-0044); Rust apps are
  built in release mode into `.selfhost/target` (ADR-0045). Start commands can use `${HOST}` and
  `${PORT}` for servers that take their address as arguments.
- **Deployments** follow a state machine. The supervisor (ADR-0013) spawns, restarts and stops
  process trees, with crash-loop backoff and rotating NDJSON log segments. Host ports are
  allocated automatically (41000–41999). A start whose port another program holds fails and
  names the port, instead of that program answering for the app. A port counts as taken when it
  can't be bound or something answers on it (macOS and Windows allow binding 127.0.0.1 beside a
  program listening on every address). The readiness and port checks hang up politely (FIN,
  reading the app's greeting) so apps that greet each connection aren't crashed by a reset. Apps set to start with the computer come back after a crash or reboot.
  Its socket is owner-only from the moment it exists (bound in a `0700` folder, then moved into
  place, like the daemon's), and a live supervisor's socket is never taken over.
- **Logs** (ADR-0028): rotated segments are compressed with zstd (`.ndjson.zst`, `node:zlib`) and read
  back transparently with the live one. Retention is a workspace default (7 days or 512 MB per
  app, whichever is hit first), set under Settings, Engine, Logs and applied by a background
  sweep in the engine. The Console downloads an app's logs (last hour, last 24 hours or
  everything kept) as text or NDJSON; the engine sends them a page at a time with secrets
  masked, and it needs the See logs permission.
- **Native and Docker drivers** (ADR-0012): each app can run on the computer or in a container.
  The Docker driver builds images from driver-agnostic plans, and handles statuses, log following
  and container stats. It works with Docker and with Podman's `docker` command. **CPU and memory limits** (ADR-0030) work in Docker only.
- **First-run guide:** after becoming the owner (and for anyone who can add apps), a full-screen
  guide has them host an example from
  [DevRoots-Studio/selfhost-examples](https://github.com/DevRoots-Studio/selfhost-examples)
  (18 apps: static, Node.js, Python, Go, PHP, Ruby, Rust, .NET, including bots and APIs), see it
  live, and learn the tabs. It can't be closed until it's done, and picks up where it was left;
  progress is kept per person on the engine. The examples are cloned into "SelfHost Apps" in the
  engine computer's home folder.
- **One-click databases** (ADR-0053): New app → A database adds PostgreSQL 17, MySQL 8.4,
  MariaDB 11, Redis 7 or MongoDB 8 as an app of its own, in Docker from an exact image, with a
  generated user and password (secret settings) and its data in a Docker volume. An app's
  settings → Environment → Connect a database adds the URL (`DATABASE_URL`…) as a secret setting;
  removing a database can delete its data too.
- **Domains and HTTPS** (ADR-0025, ADR-0052): an app's Tunnel tab adds its own domains; the
  engine runs a managed Caddy 2.11.9 (pinned SHA-512) from a config file it writes, admin API
  off, restarted when domains change, with certificates obtained and renewed automatically (Caddy's
  own CA for `*.localhost`). Each domain says whether it's waiting, secure, or why not (DNS,
  reachability, ports), and Settings → Domains picks the HTTP/HTTPS ports and a certificate email.
- **Backups** (ADR-0051), Settings → Backups: the workspace (every app's settings and secrets,
  the team) in one `.selfhost-backup` file, sealed with a passphrase so the engine's key never
  leaves it; by hand or daily, keeping the newest N; download, delete, and restore from the list
  or a file. A restore stops the apps, swaps the data in one transaction, re-seals the secrets
  under this engine's key, and restarts the engine on it (SQLite and Postgres alike).
- **Metrics history** (ADR-0050): every running app's CPU and memory are sampled in the
  background (every 10 s, every 2 s while watched) and kept as minute rollups for 7 days and hour
  rollups for 90, with averages and peaks. The Overview switches between Live, 24 hours, 7 days
  and 30 days.
- **Workbench** (ADR-0036): browse and edit files in the app folder, search them (Code tab →
  Search, Ctrl/⌘+Shift+F: match case, whole word, regex, include and exclude globs; a result
  opens the file at the match) with a managed ripgrep 15.2.0 checked against digests pinned in
  the code, else the computer's `rg`, else a built-in search, a console that runs commands
  there (with colors), CPU and memory stats per process tree or container, and Cloudflare tunnels
  (quick or named).
- **Git** (ADR-0042): status, diffs, stage, unstage and discard, commit (with the repository's
  own name and email), branches, history, fetch, pull and push with ahead and behind counts,
  merge conflicts (shown, then finished or stopped), stash (save, apply, pop, drop, view),
  tags (lightweight and annotated: list, create on HEAD or a commit, delete, push one or all),
  init, remotes, and cloning an app from a Git address. It runs the computer's own Git and never asks for anything on a terminal.
- **UI:**
  - guided Add app dialog
  - app pages with Overview (the live route from the internet through this computer to the app, CPU
    and memory over a lane of which version ran when), Console, Code (CodeMirror, VS Code shortcuts,
    quick open), Git and Tunnel tabs
  - app settings dialog: name, color, icon, how it runs, restart policy, start with the computer,
    native or Docker, limits
  - sidebar groups, kept on the engine so every member and device sees the same ones (folding a
    group is remembered per device; groups made before this move to the engine on the next start)

- **Automatic deployments** (ADR-0034, ADR-0048), in app settings → Automatic deployments:
  - **from Git:** the engine asks the app's remote for its branch's newest commit with
    `git ls-remote` (every 5 minutes by default, 1 minute to a day, with jitter and backoff;
    apps sharing a repository are asked once). It either pulls and deploys new commits by itself,
    or says how many are waiting with a "Pull and deploy" button. It only fast-forwards: a folder
    on another branch, with uncommitted changes or with commits of its own is left alone, with
    the reason shown. "Check now" asks at once.
  - **on a schedule:** every day or week at a time, or a cron expression, in the engine's time
    zone. Runs are queued jobs, so they survive restarts; a run missed while the engine was off
    runs once. A stopped app isn't started by either.
  - each deployment records what started it (a commit, a schedule)
  - **webhooks**, so a push deploys at once: `POST /hooks/<id>` takes signed deliveries from
    GitHub, Gitea and Forgejo, GitLab and Bitbucket (checked over the raw body against a secret
    sealed at rest; wrong signatures limited per address). A push runs the same check as "Check
    now"; while the webhook works, polling slows to hourly. App settings shows the payload URL
    (built from the engine's internet address, typed once per device) and the secret, once

### CLI client (`apps/cli`, ADR-0026)

- Full command-line client alternative to the desktop app, bundled inside the single-file `selfhost`
  engine as well as runnable directly with Node.
- Multi-workspace support (`selfhost workspace`, `-w/--workspace`) with AES-256-GCM encrypted
  refresh tokens (OS keychain or owner-only `0600` key file), automatic single-flight token
  rotation, local owner auto-sign-in over the local pipe (ADR-0039), and pinned-TLS remote
  workspaces (`selfhost join selfhost://join?...`, `selfhost login --address ...`).
- Complete coverage of all daemon routers: apps/services (`apps`, `deploy`, `deployments`,
  `groups`), one-click databases (`db`), env & secrets (`env`), live & exported logs (`logs`),
  live & historical stats (`stats`), remote console execution (`exec`, `terminal`), files &
  search (`files`), full Git (`git`), Cloudflare tunnels & Caddy domains (`tunnel`, `domains`),
  automation (`automation`), encrypted backups (`backups`), remote access (`remote`), team &
  RBAC (`members`, `roles`, `invites`, `devices`, `audit`), live `events` stream, and starter
  `examples`. Every command supports `--json`.
- Interactive full-screen terminal dashboard (`selfhost ui` / `selfhost top`) with live event
  updates, multi-tab views (Overview, Logs, Env, Git, Network, System), inline command runner,
  and live workspace switcher.
- Shell tab-completion generator (`selfhost completion bash|zsh|fish|powershell`).

### Toolchain (ADR-0015)

- Finds host tools safely: Node, pnpm, npm, Git, gh, Docker, cloudflared, kubectl, ripgrep, …
- Builds a capability map, turns it into feature states (ready, degraded, unavailable), and
  suggests fixes. Rechecked in the background.
- **CLI:** `selfhost tools`. **UI:** Settings → Engine → Tools, with fixes and "Check again". The
  app settings disable Docker when it's unavailable.

### Remote access (ADR-0010, ADR-0020, ADR-0060)

- Off by default, controlled by the owner. Two modes:
  - **Engine Cloudflare Tunnel (ADR-0060):** exposes the engine itself through `cloudflared` (quick `*.trycloudflare.com` tunnel for zero-config internet access, or a named tunnel with an encrypted `TUNNEL_TOKEN` and a base domain) over a loopback TLS listener so requests stay strictly on the `network` transport.
  - **Purpose-built subdomains (ADR-0060):** a configured base domain or wildcard pattern (`*.workspace1.domain.com` or `workspace1.domain.com`) fans out into five isolated subdomains (`api.<domain>` for desktop/CLI API + SSE, `join.<domain>` for clickable HTTPS invite handoff pages, `hooks.<domain>` for CA-verified Git webhooks, `status.<domain>` for public uptime probes, and `*.apps.<domain>` or root `*.<domain>` as the hosted apps namespace). Owners can also configure exact per-role hostname overrides, an optional glob or `/regex/` allowed app hostname pattern, and edit domains live while the tunnel is running. The daemon enforces host-based route boundaries per subdomain and reserves engine subdomains against app domain conflicts.
  - **Direct HTTPS (ADR-0010):** optional LAN/VPS/Tailscale listener with a self-signed identity that clients pin by SPKI public key.
- Clients (`@selfhost/client-sdk/node`, desktop broker, and CLI) support both SPKI-pinned direct TLS and standard CA-verified HTTPS for tunneled daemons.
- The tunnel is online only while Cloudflare has a connection to it, retries forever, and restarts
  itself when the engine's subdomains change. The join page refuses invites to other engines.
- Invites prefer the online tunnel and return both a clickable HTTPS `webLink` (`https://join.<domain>/join?…`) and `selfhost://join?…` link, plus `transport` (`"tunnel"` or `"direct"`). Both formats are accepted by the desktop app and `selfhost join`.
- **UI & CLI:**
  - Settings → Engine → Remote access: Internet tunnel (quick or named + base/wildcard domain + live-editable subdomain prefixes, exact overrides, and glob/regex app hostname pattern + Cloudflare ingress snippet + logs) and Direct access (on/off, address/port, status, fingerprint)
  - App Tunnel tab, Domains panel, and App Settings → Running surface the workspace's configured domain pattern, auto-suggest matching hostnames, warn on reserved engine subdomain collisions or pattern mismatches, and link directly to workspace domain settings
  - CLI: `selfhost remote tunnel <status|start|stop|remove>` and `selfhost remote subdomains` (including `--domain *.workspace.example.com`, `--<role>-host`, and `--app-pattern`)
  - Webhooks automatically populate `https://hooks.<domain>/hooks/<id>` with SSL verification kept on when a tunnel is configured
  - Invites under Members show clickable internet invite links when a tunnel is online and warn when an invite is direct/LAN-only
  - Pending invites under Members: who made each one, its roles, when it expires, and Revoke
  - a joined workspace is named after the engine's workspace (its computer's name), and can be renamed on this device from the workspace menu
  - "Join a workspace" on the start screen accepts both `https://…/join?…` and `selfhost://join?…`
  - clicking a `selfhost://join` link opens the app on the Join form, filled in (also when the app
    is already open). Packaged builds register the link type; in development set
    `SELFHOST_REGISTER_PROTOCOL=1`
  - a clear page for members without a role

### Desktop app (04-client, ADR-0022, ADR-0029, ADR-0035)

- Electron shell with a single-instance lock, a frameless window and a strict CSP (hashed inline
  scripts, fonts as files).
- The main-process **connection broker** owns every connection and token. Tokens are encrypted
  with the OS keychain (Electron's async `safeStorage`; re-sealed when the OS rotates its key, and
  kept while the keychain is only locked) and refreshed single-flight. The renderer talks to the
  broker over a MessagePort.
- Browser permissions are denied except clipboard writes from the app's own origin, and device
  pickers are never offered.
- Several workspaces with a switcher.
- **Starts the local engine** (ADR-0014) when the app opens, unless the device only uses remote
  workspaces. The start screen, and a local workspace whose engine is stopped, have a "Start the
  engine" button and show why a start failed (the end of the engine's log). The engine runs
  detached, so apps keep running after the app quits. On macOS and Linux it starts with only
  stdin, stdout and stderr open, so it never holds on to Electron's files and sockets.
  The installed app also registers it to **start at login** (ADR-0055): a launchd user agent on
  macOS, a `systemd --user` unit on Linux, and the Run key on Windows, which
  starts the engine through the app with `--start-engine` and no window. An engine that finds
  another one running exits with code 0, so the agents never restart it in a loop.
  The installed app runs the engine from **a copy per version outside the app** (ADR-0057):
  `%LOCALAPPDATA%\SelfHost Helper\engine\<version>` on Windows, and the same under Application
  Support or `~/.local/share/selfhost-helper` elsewhere. That way an update never stops the engine
  or the supervisor (Windows' installer stops every program running from the app's folder), and
  an AppImage's engine doesn't vanish with its mount. The copy is made once per version, before
  the login agent is pointed at it. The current copy and the one before it are kept; older ones
  go once nothing runs from them. When the updated app opens and finds the engine from before
  still running, it **swaps it** (ADR-0058): `system.shutdown` over the local pipe, then its own
  copy starts. The supervisor and its apps keep running, and a newer engine is left alone.
  Before the engine first starts, the app **checks the copy's files** (ADR-0032) against the
  signed list the installer ships, about 0.2 s. A damaged copy is made again once; if the app's
  own engine is damaged, it refuses, naming the file and asking to reinstall.
- **Apps from v0** (ADR-0017): on a computer that had v0, the owner is offered v0's apps instead
  of the first-run guide, and Settings → About offers them again later. The main process reads
  v0's `data.json` (V1 installs over v0, so it's in the same Electron data folder), keeps a copy
  (`data.v0-backup.json`) and never changes v0's files. Each app becomes a V1 app with what
  detection finds in its folder, or v0's own start command when that's different (one nothing
  recognised runs as a background program, without a port, as in v0). The runtime version v0
  picked, settings (keys that name secrets stay hidden), group, notes and "start with the
  computer" come along; a named tunnel is set up with v0's token through the broker, so the token
  never reaches the page. `v0-import.json` remembers what became what: importing again skips
  apps already there, also ones added by hand from the same folder.
- **Live updates:** the broker relays each connection's event stream and reconnects on its own.
  Pages reload what an event touches, with polling as a fallback. Apps, deployments, members,
  roles, invites, devices and tunnels all have events; while the stream is up, idle polls slow to
  every 30 s (members and roles don't poll at all). The daemon closes open connections on
  shutdown, so connected apps never block SIGTERM.
- UI kit on Base UI. Atom state layer that only publishes on change. React Compiler. Theme engine
  (presets, custom themes, contrast, fonts). Searchable settings.
- **No layout shift** (checked with Emil Kowalski's `fix-layout-shift` skill, measured in the
  real app at 860 and 1440 px with 4× CPU throttling): slow data, the engine booting and the
  tool check fill space that's already kept for them; buttons whose label changes
  (`SwapLabel`, `ConfirmDialog`'s `pendingLabel`) and tabs that turn bold keep their width.
  Switching App settings sections still moves the content when the section descriptions differ
  in length; that follows the click.
- **App tabs** follow the rules in [docs/design/app-tabs](design/app-tabs/README.md) and
  [docs/design/tab-contents](design/tab-contents/README.md):
  - two page frames (document and workspace); the header has one primary action, and the name
    wraps
  - the tab bar: links with a focus ring and `aria-current`; Ctrl/⌘+1…6 go to the tabs
  - Overview tiles follow the app's status first, in sans tabular numbers; charts have a text
    summary and a keyboard path
  - deployments open a detail with the whole error and their output; the list shows errors on
    two lines
  - Console marks error output in more than colour, and says what it's typing into
  - Git rows are one control each, with words for statuses and ahead/behind
  - Code never loses edits: one unsaved-work dialog, a disk change keeps your version, a failed
    load shows an error
  - one save model per kind of control in app settings
  - labels are verb plus object (Stop app, Stop tunnel); times and plurals come from `Intl`;
    nothing is smaller than 12 px
  - narrow windows: the sidebar is an overlay, the Code tree a drawer, Git one pane at a time
- **Remove from this device** in the workspace menu signs the device out of a joined workspace and
  forgets it, also when its engine can't be reached.
- **The phone app, announced:** a card in the corner says once that there's an Android app, with an
  animated scene of it starting an app on the computer. It waits for the first-run guide, takes no
  focus and never comes back once answered. Settings → Phone app keeps the scene, a QR code that
  downloads the app, and the steps to join the workspace from the phone.
- **Motion** (ADR-0046):
  - Curves come from shared tokens.
  - Popups grow from their trigger; exits are quicker than entrances.
  - Nothing animates for repeated keyboard actions (quick-open, Ctrl/⌘+B, keyboard-opened menus).
  - Reduced motion keeps fades and spinners and drops movement.

### Android app (`apps/mobile`, ADR-0061)

- The same interface in a Capacitor shell: a client only, never an engine. It joins workspaces with
  an invite link: a tapped `selfhost://` one, or either form pasted, also inside a whole message.
- Engines through a tunnel use certificates the phone trusts; direct ones are pinned by public
  key. Saved workspaces and tokens are sealed with a Keystore key.
- A phone layout: a home with every app, screens that stack, sheets, the back button, light and
  dark with matching system bars, the keyboard never over the field being typed in. Tablets keep
  the sidebar.
- Every screen fits from 320 dp wide. The system's text size scales the whole interface, so words
  don't outgrow their buttons and rows.
- Everything the desktop app does with a remote workspace works: apps and their tabs, the console,
  editing files, Git, tunnels, app and workspace settings, adding apps, saving logs and backups.
- It says when a workspace can't be reached and reconnects by itself: after a lost network, a
  change of network, a while in the background, or a start without a connection.
- Android 17's permission for the local network is asked for only by a direct link to it.

Building it needs JDK 21 and the Android SDK (platform 37), then
`pnpm --filter @selfhost/mobile run android`. A signed release takes
`SELFHOST_ANDROID_KEYSTORE`, `SELFHOST_ANDROID_KEYSTORE_PASSWORD` and `SELFHOST_VERSION`, and
`node scripts/gradle.mjs assembleRelease` in `apps/mobile`.

---

## 3. What's left

Roughly in the order I'd do it. Each item names the doc or ADR that already describes it.

### In flight (start here)

**New packaging (ADR-0059).** v1.0.0 was released on 8 Dec 2026 and **pulled back to a
pre-release** the same day: on Windows its installer left out engine files whose paths were too
long, and the first start froze while the engine was copied (fixed in #146, not merged, since the
packaging changes). Latest is v0.41.0 again, so v0 users aren't offered V1 for now. The engine
becomes one executable, installed apart from the desktop app, in four steps (ADR-0059):

1. **The single-file engine** (`apps/engine`, `selfhost`): compiled with Bun, checked on every
   OS by CI's smoke test. Done (#147).
2. `selfhost install`, `uninstall`, `start` and `stop` (per user, starts at login; CI installs
   and uninstalls it on every OS). Done (#148). Then `selfhost update`: releases carry the
   engine per OS and a signed `engine.json`, and the engine updates itself from them. Done
   (#149).
3. The desktop app stops shipping the engine and offers to install it (and runs the engine's
   `update` when the engine is older than the app). Done (#150).
4. Releases publish the engine per OS, each installed and run by CI first. Then V1 is released
   again, as 1.1.0. Done: 1.1.0 is published and marked Latest (12 Dec 2026).

**Updating from v1.0.0 on Windows fails in 1.1.0** ("Failed to uninstall old application
files ... : 2"). The uninstall an update runs first moves the old files to a temporary folder
with a longer path, and v1.0.0's bundled engine had paths of up to 258 characters. The installer
now deletes that folder in place first (`apps/client/build/installer.nsh`), with the long-path
prefix: with a user name longer than 5 letters its paths pass 259 already, which NSIS's `RMDir`
can't delete. `release.yml` installs v1.0.0, then the new build over it, on Windows. Ships in
1.1.1. Until then, deleting
`%LOCALAPPDATA%\Programs\selfhost-helper\resources\selfhost` lets 1.1.0 install.

**1.1.0's engine doesn't start on users' computers** (pulled back to a pre-release on 12 Dec
2026; v0.41.0 is Latest again). Bun didn't embed SQLite's addon: better-sqlite3 looked for it in
the build machine's `node_modules`, which only CI's machine has, so the smoke test passed there.
The compile script now `require`s the addon directly so it's embedded, `selfhost serve` passes it
to `@selfhost/db` (`useSqliteAddon`), and in CI the smoke test moves the addon packages out of
`node_modules` until the engine answers. Ships in 1.1.1.

The app used to ask the engine to update only once it answered, which a 1.1.0 engine never does,
so an app updated to 1.1.1 kept starting the broken engine. Before starting the installed engine,
the app now reads its `--version` and runs its `update` when it's older than the app (1.1.0's
`update` works). Ships in 1.1.1.

After that, an engine rewrite in a compiled language (Rust or another) is on the table, behind
the same API.

To release:

1. Tag `vX.Y.Z` on an up-to-date, green `main` and push the tag. `release.yml` builds the four
   installers (macOS x64 on tags only) and the engine for each of them, compiled with the
   release key's public half and run by the smoke test. It lists the engines in `engine.json`
   and signs it with `SELFHOST_RELEASE_KEY` (the `production` environment; an Ed25519 key in
   PKCS#8 PEM), then drafts the release with v0's newest release carried in.
   `walkthrough.yml` runs the full walkthrough on macOS and Ubuntu.
2. Check the draft: the installers, `v1.yml`, `v1-mac.yml` (both Macs), `v1-linux.yml`, the four
   engines (`selfhost-X.Y.Z-<os>-<arch>`), `engine.json` and `engine.json.sig`, v0's
   `latest.yml` and `.exe`, and `SHA256SUMS.txt`.
3. Until `release.yml` signs the Android app, build its signed APK by hand from the tag (see the
   Android app, above). Attach it to the draft twice, as `SelfHost-Helper-X.Y.Z-android.apk` and as
   `SelfHost-Helper-android.apk`, and add both lines to `SHA256SUMS.txt`. The second name never
   changes: the desktop app's link and QR code download it from the Latest release, so every
   release needs it. Always the same key, or phones refuse the update. First done for 1.4.0,
   without the second name.
4. Only then publish it, marked Latest: the desktop app installs the engine from the Latest
   release, engines update from it, and the phone app's link points to it.
5. A v0 fix is released from the `v0` branch with `npm run publish:prod` on Windows (v0's native addon
   needs Visual Studio's C++ tools), not marked Latest (ADR-0056), and reaches v0 users with the
   next V1 release.

### Next up (small, finishes what's there)

- **Walkthrough checks for the app tab rules** ([app-tabs](design/app-tabs/guidelines.md) §11):
  `full.mjs` should check each tab's focus rings, its stopped state and the 430×280 layout.
  The rules themselves are in the app (see Desktop app, above).

- **The Android app in releases** (ADR-0061): sign it in `release.yml` with the key as a
  `production` secret and attach the APK there under both names (by hand for now), then tell the
  app when a newer one is out. Then crash notifications, scanning an invite's QR code, and iOS.

### Core features still missing

1. **Languages, the rest:** done; Poetry and Pipenv lockfiles install as exact pins (ADR-0047). Every language on the list
   has a detector and a managed runtime: Python (ADR-0037), Go (ADR-0038), Java (ADR-0040),
   .NET (ADR-0041), Ruby (ADR-0043), PHP (ADR-0044) and Rust (ADR-0045).
2. **Git, the rest** (16): rebase and per-line staging. The basics, stash and tags are done
   (ADR-0042).
3. **Push-to-deploy:** done (polling, schedules and webhooks; ADR-0034, ADR-0048). Webhooks need
   the engine reachable from the internet; Domains and HTTPS (item 4) will make that easier.
4. **Domains and HTTPS:** done (ADR-0025, ADR-0052). Static files served by Caddy directly, and the
   engine itself at a domain (for webhooks), are later changes.
5. **One-click databases:** done (ADR-0027, ADR-0053). Dumps of their data as backups, and a
   shared Docker network for apps in Docker, are later changes.
6. **Logs, the rest:** search across logs (a streaming scan over a time range, ADR-0028), the
   per-segment index for seeking by time, and per-app retention overrides. Compression,
   retention and download are done.
7. **Health checks and alerts** (12-observability), and notifications in the app and on external
   channels. Metrics history is done (ADR-0050).
8. **Backups, the rest:** per-app data snapshots (Docker volumes, app folders).
   Workspace backups and restore are done (ADR-0051).
9. **LSP** in the code editor (16): language servers run on the engine's computer. Search in
   files is done.
10. **Docker extras:** prune old images, build-time environment variables (build args), and a
    registry login.
11. **Kubernetes driver** (ADR-0012, 08). The capability map already has `kubectl`.

### Shipping

12. **Packaging** (ADR-0032, 13):
    - client installers with the daemon bundled, declaring the `selfhost://` link type (Linux
      `.desktop` `x-scheme-handler/selfhost`, macOS `CFBundleURLTypes`, Windows registry)
    - a setting for ADR-0014's other modes (only while the app runs, or a system service), and
      removing the login agent on uninstall on macOS and Linux (Windows' uninstaller does it,
      ADR-0057). The per-user login agent is done (ADR-0055)
    - integrity checks, the rest: the engine checking itself when it starts (the loader, with
      V8 bytecode), so the login agents' starts are checked too. The app's check is done: the
      stage script lists every engine file's SHA-256 in `manifest.json`, release builds sign it
      with our Ed25519 key (`SELFHOST_RELEASE_KEY`), and the app refuses to start an engine
      whose files or list don't match
    - unsigned distribution (ADR-0018), including the macOS flow
13. **Auto-update:** done. The installed app checks 10 s after start and every 6 hours
    (electron-updater). V1 updates on the `v1` channel (`v1*.yml`), and each V1 release carries
    v0's newest release as `latest*.yml`, so v0 installs are never offered V1 by surprise
    (ADR-0056). Windows and AppImage installs download in the background and install on quit.
    macOS (unsigned, so Squirrel.Mac can't install) and deb/rpm installs say a new version is out
    and open its release page. The engine from before an update is swapped for the app's own,
    with apps kept running (ADR-0058).
14. **v0 → V1 bridge release** (ADR-0017): the v0.41 update on `main` (merged, #131) reads
    `v1.yml` from the Latest release and offers Upgrade (backs v0's data up and switches its
    updater to the `v1` channel) or Stay on v0. Released as v0.41.0. V1's importer is done; v0's
    still-running apps aren't adopted (v0 stops them when it quits for the update, and the
    importer starts the ones that started with v0).
15. **Onboarding, the rest:** sample apps with a database, and a guide for people who join a
    workspace (they can't add apps). The first-run guide and the examples repo are done.
16. **Tray** with live controls for every workspace (16). Start minimized and launch at login.
17. **Product analytics**, opt-in through PostHog (ADR-0016).
18. **Landing page**: built, as two pages on one site. `apps/landing-simple` is the main one, and
    `apps/landing` (GSAP, Lenis) is the big, animated one at `/show`; each links to the other.
    Both are TanStack Start prerendered to static files. `pnpm --filter @selfhost/landing-simple
build:site` builds the two together. Left: a Vercel project pointed at the repo (root directory
    `apps/landing-simple`, which reads `vercel.json` there) and a domain.

---

## 4. Suggestions

Things I noticed along the way that aren't in any doc yet.

- **Ruby gems with native code on Windows.** The managed Ruby there is RubyInstaller's archive
  without the DevKit, so a gem that compiles C (Puma, so most Sinatra and Rails apps) can't
  install. The deployment's error now says what to install (MSYS2's UCRT64 toolchain) or to use
  Docker. Bringing that compiler ourselves the first time a gem needs it (`ridk install`, a large
  download) would remove the step. Until then the full walkthrough runs in CI on macOS and Ubuntu
  only (PR #120).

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
- **Record a decision for limits on native apps:** today they're Docker only (ADR-0030). Job
  Objects on Windows and cgroups on Linux could cover native apps later, but that isn't decided.
- **Run `pnpm audit` before each release.** `--prod` is clean. On 5 Dec 2026 the full audit
  still lists build tools only, with no upstream fix yet: `tar` 7 (symlink escapes and DoS while
  unpacking) through electron-builder 26.18, which hasn't moved to tar 8, and an old `esbuild`
  through drizzle-kit's `@esbuild-kit` loader (its dev-server bug; we never serve). Bump them when
  electron-builder and drizzle-kit do.
- **Keep this page current:** tick items off in the PR that does them.
