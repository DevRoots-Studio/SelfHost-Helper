/** Top-level and per-command help text for `selfhost`. */

export const HELP = `selfhost — SelfHost Helper command-line client

Usage:
  selfhost <command> [subcommand] [options]
  selfhost help <command>

Auth & workspaces:
  login         Claim or sign in to a local engine, or pair as owner of a remote one
  join          Join a remote workspace with a selfhost://join invite link
  whoami        Show the signed-in user, workspace, and permissions
  workspace     Manage saved workspaces (list, current, use, rename, remove, join)
  pair          Show the one-time owner setup code of the local engine

Apps & runtime:
  apps          Manage apps (list, info, detect, add, update, config, remove, deploy, stop, restart, deployments)
  deploy        Deploy an app (--wait streams status until running/failed)
  deployments   Show deployment history for an app
  groups        Manage app sidebar groups (list, create, update, delete)
  db            One-click Docker databases (engines, create, connect)
  env           Manage environment variables & secrets (list, get, set, unset, import)
  logs          View, follow (-f), export logs, and manage retention
  stats         Live CPU/memory stats (--watch) and historical rollups (history)

Workbench:
  exec          Run a command in an app's folder with its env & managed runtime
  terminal      Manage app console sessions (run, sessions, kill, clear)
  files         Browse, read, write, move, delete, and search app files
  git           Full Git workflow for an app (status, diff, log, stage, commit, branches, pull, push, stash, tag, clone)

Exposure & automation:
  tunnel        Cloudflare tunnels (status, start, stop, remove)
  domains       Custom domains & HTTPS via Caddy (list, add, remove, settings)
  automation    Push-to-deploy, webhooks, and scheduled redeploys

Operations & team:
  backups       Encrypted workspace backups & restore (list, create, download, remove, passphrase, settings, restore)
  remote        Configure remote HTTPS access (status, enable, disable)
  members       Manage workspace members (list, set-roles, remove)
  roles         Manage custom roles & permissions (list, create, update, delete, permissions)
  invites       Create, list, and revoke member invites
  devices       List and revoke paired devices
  audit         View workspace audit log
  events        Stream live workspace events
  examples      List and start starter example apps (onboarding)

Interactive & diagnostics:
  ui            Launch the full-screen interactive terminal dashboard (alias: top)
  status        Show whether the daemon is running and its version
  tools         Show host tools and feature readiness (--refresh checks again)
  completion    Generate shell completion scripts (bash, zsh, fish, powershell)

The installed single-file engine also has:
  install       Install it for you: starts at login (no administrator needed)
  uninstall     Remove it, and stop it and its apps (their data stays)
  update        Update it to the newest release (--check only checks)
  start         Start the engine in the background
  stop          Stop the engine (apps keep running)
  serve         Run the engine in this terminal

Global options:
  -w, --workspace <name|id>   Run against a specific saved workspace
      --pipe <path>           Talk directly to a local daemon pipe/socket
      --json                  Output machine-readable JSON
      --no-color              Disable colored output
  -h, --help                  Show help (works on any command)
  -v, --version               Show the version
`;

export const COMMAND_HELP: Record<string, string> = {
  install: `selfhost install — Install this engine for you

Usage:
  selfhost install

Copies it to your programs, starts it at login and starts it now. No administrator needed.
An engine that's already installed is replaced; your apps and their data stay.`,

  uninstall: `selfhost uninstall — Remove the engine

Usage:
  selfhost uninstall

Stops the engine and every app it runs, and removes it from login. Your apps' data stays.`,

  update: `selfhost update — Update the engine to the newest release

Usage:
  selfhost update [--check]

Options:
  --check   Only say whether there's a newer version

Your apps keep running while the engine restarts.`,

  start: `selfhost start — Start the engine in the background

Usage:
  selfhost start`,

  stop: `selfhost stop — Stop the engine

Usage:
  selfhost stop

Your apps keep running. "selfhost start" brings the engine back.`,

  serve: `selfhost serve — Run the engine in this terminal

Usage:
  selfhost serve

Stops when you close the terminal. "selfhost start" runs it in the background instead.`,

  login: `selfhost login — Sign in to a local or remote engine as owner

Usage:
  selfhost login [--name <display-name>] [--label <workspace-label>] [--device <name>]
  selfhost login --address <host:port> --fingerprint <SHA256:...> --code <XXXX-XXXX-XXXX> --name <display-name>

Notes:
  On a local engine without an owner, this claims ownership automatically.
  On an already-claimed local engine, this signs the owner in over the local pipe (ADR-0039).`,

  join: `selfhost join — Join a remote workspace over Cloudflare tunnel or pinned HTTPS

Usage:
  selfhost join <https://…/join?… | selfhost://join?…> --name <display-name> [--label <name>] [--device <name>]
  selfhost join --address <api.example.com> --code <XXXX-XXXX-XXXX> --name <display-name>
  selfhost join --address <host:port> --fingerprint <SHA256:...> --code <XXXX-XXXX-XXXX> --name <display-name>`,

  workspace: `selfhost workspace (alias: ws) — Manage saved workspaces

Subcommands:
  list | ls                      List saved workspaces (* marks active)
  current                        Show active workspace details
  use <name|id>                  Switch active workspace
  rename <name|id> <new-label>   Rename a saved workspace on this device
  remove <name|id>               Remove a saved workspace
  join <link> --name <name>      Join a remote workspace`,

  apps: `selfhost apps (alias: app) — Manage apps & services

Subcommands:
  list | ls [--group <name>] [--status <state>]
  info <app>
  detect <path>
  add <path> [--name <name>] [--clone <git-url>] [--no-deploy] [--wait]
             [--env KEY=VAL ...] [--secret KEY=VAL ...]
             [--runtime <name[@version]>] [--install <cmd>] [--build <cmd>]
             [--start <cmd>] [--static-output <dir>] [--port-protocol http|tcp|none]
             [--start-timeout <sec>] [--workdir <rel-dir>] [--shell]
  update <app> [--name ...] [--description ...] [--clear-description]
               [--color <key|none>] [--icon <key|none>] [--group <name|none>]
  config <app> [--driver native|docker] [--restart never|on-failure|always]
               [--autostart true|false] [--port <n>] [--cpus <n|none>] [--memory <mb|none>]
               [--runtime ...] [--install ...] [--build ...] [--start ...]
               [--static-output ...] [--port-protocol ...] [--start-timeout <sec>]
  remove <app> [--delete-data] [--yes]
  deploy <app> [--wait]
  stop <app>
  restart <app> [--wait]
  deployments <app> [--limit <n>]`,

  deploy: `selfhost deploy — Build and start an app

Usage:
  selfhost deploy <app> [--wait] [--service <name>]`,

  deployments: `selfhost deployments — View deployment history

Usage:
  selfhost deployments <app> [--limit <n>] [--service <name>]`,

  groups: `selfhost groups (alias: categories) — Manage workspace app groups

Subcommands:
  list | ls
  create <name> [--color <key>]
  update <group> [--name ...] [--color <key|none>] [--order <n>]
  delete <group>`,

  db: `selfhost db (alias: databases) — One-click Docker databases

Subcommands:
  engines                        List supported database engines
  create <engine> <name>         Create a database (postgres, mysql, mariadb, redis, mongodb)
  connect <app> <database>       Add database connection URL as a secret env var on an app`,

  env: `selfhost env — Environment variables & secrets

Subcommands:
  list <app> [--reveal]
  get <app> <KEY>
  set <app> KEY=VALUE [KEY2=VALUE2 ...] [--secret]
  unset <app> KEY [KEY2 ...]
  import <app> <file|-> [--secret] [--replace]`,

  logs: `selfhost logs — View, follow, export app logs & retention

Usage:
  selfhost logs <app> [-f|--follow] [-n|--lines <n>] [-t|--timestamps]
  selfhost logs export <app> [--format text|ndjson] [--since 1h|24h|7d] [--out <file>]
  selfhost logs retention
  selfhost logs retention set [--days <n>] [--size-mb <n>]`,

  stats: `selfhost stats — CPU & memory metrics

Usage:
  selfhost stats <app> [--watch]
  selfhost stats history <app> [--range 1h|24h|7d|30d]`,

  exec: `selfhost exec — Run a command in an app's folder

Usage:
  selfhost exec <app> [--detach] [--] <command...>`,

  terminal: `selfhost terminal — Manage app console sessions

Subcommands:
  run <app> [--detach] [--] <command...>
  sessions <app>
  kill <session-id>
  clear <app>`,

  files: `selfhost files — Browse, edit, and search files inside an app

Subcommands:
  ls <app> [path]
  cat <app> <path>
  write <app> <path> (--from <local-file> | --content <text> | --stdin)
  mkdir <app> <path>
  touch <app> <path>
  mv <app> <from> <to>
  rm <app> <path>
  search <app> <query> [--regex] [--case-sensitive] [--whole-word] [--include <globs>] [--exclude <globs>] [--limit <n>]`,

  git: `selfhost git — Git operations for an app folder

Subcommands:
  status <app>
  diff <app> <path> [--staged]
  log <app> [--limit <n>] [--skip <n>]
  init <app>
  stage <app> [paths...]
  unstage <app> [paths...]
  discard <app> <paths...>
  commit <app> -m <message> [--amend]
  identity <app> --name <name> --email <email>
  branches <app>
  checkout <app> <branch> [-b|--create] [--from <ref>]
  branch-delete <app> <branch> [--force]
  fetch | pull | push <app> [--remote <name>]
  abort <app>
  stash <list|save|apply|pop|drop|diff> <app> [...]
  tag <list|create|delete|push> <app> [...]
  remote add <app> <name> <url>
  clone <url> <path>`,

  tunnel: `selfhost tunnel — Cloudflare tunnels

Subcommands:
  status <app>
  start <app> [--quick | --token <token> [--hostname <host>]] [--autostart]
  stop <app>
  remove <app>`,

  domains: `selfhost domains — Custom domains & automatic HTTPS (Caddy)

Subcommands:
  list <app>
  add <app> <hostname>
  remove <app> <hostname|id>
  settings
  settings set [--http-port <n>] [--https-port <n>] [--email <email|none>]`,

  automation: `selfhost automation — Push-to-deploy, webhooks, and scheduled redeploys

Subcommands:
  status <app>
  git <app> --mode off|deploy|notify [--branch <name|auto>] [--interval <minutes>]
  schedule <app> (--daily HH:MM | --weekly HH:MM --day 0-6 | --cron "<expr>" | --off)
  webhook <app> <create|rotate|remove>
  check <app>
  deploy-pending <app>`,

  backups: `selfhost backups (alias: backup) — Encrypted workspace backups & restore

Subcommands:
  list | status
  create
  download <name> [--out <file>]
  remove <name>
  passphrase [<passphrase> | --stdin]
  settings [--daily <HH:MM|off>] [--keep <n>]
  restore (--name <name> | --file <path>) [--passphrase <pass> | --passphrase-stdin] [--yes]`,

  remote: `selfhost remote — Remote HTTPS access, Cloudflare tunnel, and subdomains

Subcommands:
  status
  enable [--host <host>] [--port <port>]
  disable
  tunnel status
  tunnel start [--quick | --token <token> --domain <domain|*.domain>]
               [--api <prefix>] [--join <prefix>] [--hooks <prefix>] [--status <prefix>] [--apps <prefix|none>]
               [--api-host <host>] [--join-host <host>] [--hooks-host <host>] [--status-host <host>] [--apps-host <host>]
               [--app-pattern <glob|/regex/>]
               [--autostart | --no-autostart]
  tunnel stop
  tunnel remove
  subdomains [--domain <domain|*.domain|none>]
             [--api <p>] [--join <p>] [--hooks <p>] [--status <p>] [--apps <p|none>]
             [--api-host <host|none>] [--join-host <host|none>] [--hooks-host <host|none>]
             [--status-host <host|none>] [--apps-host <host|none>]
             [--app-pattern <glob|/regex/|none>]`,

  members: `selfhost members — Manage workspace members

Subcommands:
  list
  set-roles <member> [role1 role2 ...]
  remove <member>`,

  roles: `selfhost roles — Manage custom roles & permissions

Subcommands:
  list
  permissions
  create <name> --permissions PERM1,PERM2 [--position <n>] [--color <#rrggbb>]
  update <role> [--name ...] [--permissions ...] [--position <n>] [--color <#rrggbb|none>]
  delete <role>`,

  invites: `selfhost invites — Manage workspace invites

Subcommands:
  list
  create [--role <role> ...] [--expires <hours>] [--address <host:port>]
  revoke <invite-id>`,

  devices: `selfhost devices — Manage paired devices

Subcommands:
  list [--all]
  revoke <device-id>`,

  audit: `selfhost audit — View workspace audit log

Usage:
  selfhost audit [--limit <n>] [--before <event-id>]`,

  events: `selfhost events — Stream live workspace domain events

Usage:
  selfhost events [--json]`,

  examples: `selfhost examples (alias: onboarding) — Starter example apps

Subcommands:
  list
  start <example-id>
  status
  complete`,

  status: `selfhost status — Show daemon status, version, API level, and platform

Usage:
  selfhost status [--pipe <path>] [-w <workspace>] [--json]`,

  pair: `selfhost pair — Show the one-time owner setup code of the local engine

Usage:
  selfhost pair [--pipe <path>] [--json]`,

  tools: `selfhost tools — Show host tools and feature availability

Usage:
  selfhost tools [--refresh] [--pipe <path>] [-w <workspace>] [--json]`,

  ui: `selfhost ui (aliases: top, tui) — Interactive terminal dashboard

Usage:
  selfhost ui [-w <workspace>] [--pipe <path>]

Shortcuts:
  ↑/↓ or j/k    Select app
  1-6 / Tab     Switch view (Overview, Logs, Env, Git, Network, System)
  d / s / r     Deploy / Stop / Restart selected app
  : or /        Run a command in the selected app's folder
  w             Switch saved workspace
  ?             Toggle keyboard shortcut help
  q / Ctrl+C    Quit`,

  completion: `selfhost completion — Generate shell tab-completion scripts

Usage:
  selfhost completion <bash|zsh|fish|powershell>

Examples:
  eval "$(selfhost completion bash)"
  eval "$(selfhost completion zsh)"
  selfhost completion fish > ~/.config/fish/completions/selfhost.fish
  selfhost completion powershell | Out-String | Invoke-Expression`,
};
