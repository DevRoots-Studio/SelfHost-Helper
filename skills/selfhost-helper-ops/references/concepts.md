# How SelfHost Helper runs your apps

SelfHost Helper lets you manage apps on a computer or server through the desktop app or the `selfhost` command line. Each **workspace** belongs to one SelfHost Helper engine. You can connect to a local engine or join a remote workspace shared by its owner.

## The pieces you may encounter

- **Engine**: the installed SelfHost Helper runtime on the computer that hosts the apps. It includes the daemon and CLI. The engine can keep working after the desktop window closes.
- **Daemon**: the engine service that stores workspace settings, accepts requests from the desktop app and CLI, coordinates deployments, and reports status, logs, and metrics.
- **Supervisor**: a helper process that manages native app processes. It can keep those apps running through a daemon restart and applies their restart policy.
- **App**: the project or service you add to a workspace. The source folder belongs on the engine host. For a remote workspace, a path means a path on that remote computer.
- **Driver**: where an app runs. Native runs as a supervised process on the engine host. Docker runs as a container and needs Docker available on that host. One-click databases use Docker.
- **Deployment**: a build and start attempt for an app. It has a state and history; inspect deployments and logs to understand failures.
- **Tunnel/domain**: ways to make an app reachable from the internet. A Cloudflare tunnel can work without opening inbound ports. A custom domain uses Caddy and needs matching DNS and reachable HTTP/HTTPS ports.

## What happens when you deploy

SelfHost Helper detects common app types and proposes an install/build/start plan. Detection inspects project files; deployment runs the plan's commands on the engine host. Managed runtimes can be downloaded for apps, so the host does not need every language runtime installed globally. The supervisor or Docker then runs the app and reports state back through the daemon.

A failed deployment usually leaves the useful details in `selfhost deployments <app>` and `selfhost logs <app>`. Check `selfhost tools` for host prerequisites such as Docker and Git. A local app URL shown by SelfHost Helper is not automatically a public URL; use a tunnel or domain when internet access is requested.

## Data and lifecycle

Stopping an app stops its service but keeps its configuration. Stopping the engine leaves supervised native apps running. Removing an app deletes its managed record and stops/removes its runtime resources; Docker volume data is kept unless you explicitly request `--delete-data`. App source files are separate from the database volume.

Changing environment values does not apply them to a running process until it is redeployed. Restart policy and auto-start settings take effect on a later start; Docker resource limits require the Docker driver and apply on a later deployment. Switching drivers stops the app on its previous driver.

Workspace access is permission-based. Owners can manage everything; members may have limited roles. `selfhost whoami` reports your effective permissions. If an action is forbidden, ask a workspace owner to grant the needed role rather than trying to bypass access controls.

For command syntax and recipes, read [cli-workflows.md](cli-workflows.md). Use `selfhost help <command>` to see syntax supported by the installed engine version.
