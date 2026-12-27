# CLI workflows

The CLI is distributed as `selfhost` with the single-file engine and can also be installed separately. Use the binary available to the target environment. The CLI communicates with the daemon; it does not itself run app processes. Global flags can be placed among command arguments before `--`:

```text
selfhost [--workspace <name|id>] [--pipe <local-pipe>] [--json] <command> ...
```

`--pipe` targets a local pipe/socket directly and bypasses saved workspace selection. `--json` emits structured JSON. Examples below assume the active workspace is the intended one.

## Connect and identify the target

```sh
selfhost status
selfhost workspace list
selfhost workspace current
selfhost whoami
selfhost tools
```

`status` is public and checks daemon reachability/version. `tools` reports host capability and feature readiness; `tools --refresh` probes again. If local status reports no daemon, check the engine installation/service before trying app operations. The installed engine supports `selfhost start`, `stop`, `serve`, `install`, `uninstall`, and `update [--check]`; these affect the engine lifecycle, so only use the one that matches the user's request. Stopping the engine leaves managed app processes running; uninstalling stops apps but preserves their app data.

For local first use, `selfhost pair` displays a one-time owner setup code only if the local engine has no owner; `selfhost login --name <display-name>` claims or signs in as local owner. For a remote owner, the endpoint must be HTTPS and pinned by its SHA-256 fingerprint. For a team member, use an invite link with `selfhost join <selfhost://join?...> --name <display-name>`. Owner setup codes and join links are sensitive, short-lived credentials; never invent or expose them.

## List, inspect, and manage apps

```sh
selfhost apps list
selfhost apps info <app>
selfhost deployments <app> --limit 20
selfhost logs <app> --lines 200 --timestamps
selfhost stats <app>
selfhost apps stop <app>
selfhost apps restart <app> --wait
selfhost deploy <app> --wait
```

`<app>` can be an app ID, slug, case-insensitive exact name, or unique prefix. For a multi-service app select a service with `--service <name|id>` or `<app>/<service>`. Without a selector, commands use the first service.

`apps stop` stops the selected service. `deploy` builds/starts a new deployment; `restart` stops a running service and deploys it again. Deployments are queued asynchronously unless `--wait` is supplied. A new deployment replaces/cancels an in-progress deployment for that service; the previous app stays available while its replacement is built when the driver supports it.

Rename, description, icon, color, and group are project metadata:

```sh
selfhost apps update <app> --name "New name" --description "..." --group <group>
selfhost groups list
selfhost groups create <name>
```

### Add an app

App source must be accessible to the **engine host**. For a local workspace, `<path>` is resolved on the machine running the CLI. For a remote workspace, pass a path as it exists on the remote engine host. `--clone <git-url>` clones through the selected daemon into the requested path.

First inspect the proposed detection plan:

```sh
selfhost apps detect <path>
```

Detectors cover Node.js, Python, Go, Java, .NET, Ruby, PHP, Rust, and static apps; they infer install/build/start steps, runtime, and ports from project files. Review the explanation and warnings. For unrecognized projects supply a start command or static output directory. Then add and deploy:

```sh
selfhost apps add <path> --name <name> --wait
selfhost apps add <path> --clone <git-url> --name <name> --wait
```

`apps add` deploys immediately by default. Use `--no-deploy` to create/configure without starting a deployment. Manual-plan options include repeated `--install` and `--build`, `--start`, `--runtime <name[@version]>`, `--static-output <dir>`, `--port-protocol http|tcp|none`, `--workdir <relative-dir>`, `--start-timeout <seconds>`, and `--shell`. Shell mode is for plans that need shell syntax; otherwise command strings are split into executable/argument arrays. Keep commands and paths grounded in the actual app files.

Environment at creation: `--env KEY=VALUE` stores plain values; repeated `--secret KEY=VALUE` stores encrypted secrets. Later changes:

```sh
selfhost env list <app>
selfhost env set <app> KEY=value
selfhost env set <app> API_TOKEN=<value> --secret
selfhost env import <app> .env --secret
selfhost env unset <app> KEY
```

Env updates do not restart a running app. Redeploy to apply them. `env import` merges by default; `--replace` removes keys absent from the file. Do not put real credentials in examples or echo them back. The `--secret` and `--token` arguments can be visible in shell history/process arguments; use a trusted interactive/private invocation method when available and do not persist the command in logs.

Configuration:

```sh
selfhost apps config <app> --driver native|docker
selfhost apps config <app> --restart never|on-failure|always --autostart true|false
selfhost apps config <app> --port <1024-65535>
selfhost apps config <app> --cpus <n|none> --memory <mb|none>
```

Config changes to restart policy/autostart apply next time the app starts; resource limits apply next deployment and require Docker. Switching native/Docker stops the service on its former driver. Deploy after changing driver/plan if it should run with the new configuration. Changing install/build/start commands may require `SERVICE_EDIT_COMMANDS` permission.

Removal is destructive to the managed app record and runtime. `selfhost apps remove <app>` asks interactively; noninteractive use requires `--yes`. `--delete-data` additionally removes the Docker app's stored data volume. Check the exact app and whether its data must survive before running it. The source folder is not the app's managed data volume.

## Databases and containers

Built-in one-click database apps use Docker and need a working Docker-compatible engine on the host:

```sh
selfhost db engines
selfhost db create postgres <name>
selfhost db connect <app> <database>
```

Supported engines: `postgres`, `mysql`, `mariadb`, `redis`, `mongodb`. `db connect` adds the engine's connection URL as an encrypted app env setting (`DATABASE_URL`, `REDIS_URL`, or `MONGODB_URL`); redeploy the app to apply it. Verify database and app status separately. If Docker is unavailable, check `selfhost tools` and fix the host capability; do not switch to native for a database image.

Regular services default to the native driver. Docker can be selected with `apps config --driver docker`; Docker is required for CPU/memory limits. A plan with an existing Dockerfile is detected for Docker. Confirm Docker readiness before switching/creating a Docker service.

## Public exposure

### Cloudflare tunnel

```sh
selfhost tunnel status <app>
selfhost tunnel start <app> --quick
selfhost tunnel start <app> --token <cloudflare-tunnel-token> --hostname <host> --autostart
selfhost tunnel stop <app>
selfhost tunnel remove <app>
```

A quick tunnel needs an app port and produces a temporary `trycloudflare.com` URL. A named tunnel needs the connector token and can use a hostname. `--autostart` persists that the tunnel should return when the daemon starts; without it, it is not configured to resume after daemon restart. `stop` disables auto-start but keeps configuration; `remove` deletes configuration. Check status for `online`, `failed`, URL, and error. Public exposure makes the app reachable from the internet; only configure it when requested.

### Custom domain with Caddy

```sh
selfhost domains settings
selfhost domains add <app> app.example.com
selfhost domains list <app>
selfhost domains remove <app> app.example.com
selfhost domains settings set --email admin@example.com
```

Caddy manages domain routing and automatic HTTPS. Configure DNS to point the hostname at the engine host and make required HTTP/HTTPS ports reachable. Inspect `domains settings` and `domains list` when a domain is pending or failed. Do not change global Caddy ports/email unless needed for the requested hostname.

## Automation and operations

```sh
selfhost automation status <app>
selfhost automation git <app> --mode deploy --branch main --interval 5
selfhost automation schedule <app> --daily 03:00
selfhost automation schedule <app> --weekly 03:00 --day 0
selfhost automation schedule <app> --off
selfhost automation webhook <app> create|rotate|remove
selfhost automation check <app>
selfhost automation deploy-pending <app>
```

Git automation supports `off`, `deploy`, and `notify`; inspect the app's Git remote/branch and current automation before enabling. Webhook create/rotate returns a secret onceâ€”save it only where the user asked and do not repeat it. Scheduled redeploys use the workspace timezone shown by `automation status`.

Other useful commands: `selfhost git ...` for repository operations; `selfhost exec <app> -- <command...>` for a one-off command in the app environment; `selfhost files ls|cat|search ...` for app source inspection; `selfhost terminal sessions <app>` to inspect persistent command sessions; `selfhost backups status|list|create|download|restore ...` for encrypted workspace backups; `selfhost events` for live workspace events.

### Restore a workspace backup

```sh
selfhost backups status
selfhost backups list
selfhost backups restore --name <backup-name>
# or restore a downloaded backup:
selfhost backups restore --file <path>
```

Restore replaces the entire selected workspace and restarts its engine. Before running it, verify the target with `selfhost workspace current` (or `-w <workspace>`), check the exact backup name or file, and tell the user that the current workspace will be replaced and the engine restarted. The CLI prompts for confirmation and the backup passphrase interactively; `--yes` bypasses the confirmation prompt. Use `--yes` only when the user has clearly asked to proceed. Prefer the passphrase prompt or `--passphrase-stdin` over `--passphrase <value>` so the passphrase is not left in shell history or process arguments.

## Troubleshooting

1. Confirm target and permissions: `workspace current`, `whoami`; a forbidden operation may need a workspace role change by an owner.
2. Check daemon and host capabilities: `status`, `tools`, and if appropriate `tools --refresh`.
3. Inspect `apps info`, recent deployments, and logs. Deployment errors usually identify missing runtime, failed install/build, or start/health timeout.
4. For containers, verify Docker is available on the daemon host. For domains, inspect Caddy status, DNS, and port reachability. For tunnels, inspect tunnel status/logs and confirm app has a listening port.
5. After a fix, deploy once and verify. Do not loop destructive retries or reinstall/update the engine unless the user asked for lifecycle maintenance.

Use `selfhost help <command>` for exact current syntax. Top-level help lists workspace/team/backup and less common commands not repeated above: `members`, `roles`, `invites`, `devices`, `audit`, `remote`, `pair`, `examples`, and `completion`.
