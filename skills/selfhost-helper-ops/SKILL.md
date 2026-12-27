---
name: selfhost-helper-ops
description: Operate SelfHost Helper workspaces to host, deploy, configure, expose, troubleshoot, and maintain apps through its selfhost CLI or desktop client.
metadata:
  short-description: Host and manage apps with SelfHost Helper
---

# SelfHost Helper operations

Use this skill when a user asks you to operate apps or workspaces managed by **SelfHost Helper** (CLI name: `selfhost`). It covers hosting new apps, managing deployments and runtime settings, databases, tunnels, custom domains, automation, and troubleshooting.

## Choose a control surface

- Prefer the installed `selfhost` CLI for repeatable operations and machine-readable results. Start with `selfhost --help` or `selfhost help <command>` if syntax differs from the examples here. Installed releases can expose different command versions.
- Use `--json` for scripts or when you need to inspect exact fields. Check the process exit code as well as output; CLI errors use nonzero exit codes.
- Use `-w <workspace>` when more than one saved workspace exists. `selfhost workspace list` shows saved targets and `selfhost workspace use <name|id>` changes the active target.
- The default target is the local engine. A remote workspace must already be joined or paired and saved; use `selfhost join <invite-link> --name <display-name>` for a member invite or `selfhost login --address ... --fingerprint ... --code ... --name ...` only when setting up a remote owner.
- The desktop client is an alternative when the user asks for UI interaction or an operation needs UI-only functionality. Its main process connects to the same daemon API.

## Safe operating loop

1. Identify the intended engine/workspace with `selfhost status`, `selfhost workspace current`, and `selfhost whoami`. Use `selfhost tools` to see whether Docker, Git, cloudflared, and required features are ready on the **engine's host**.
2. Inspect current app state with `selfhost apps list`, then `selfhost apps info <app>` and relevant `logs`, `deployments`, `automation`, `domains`, or `tunnel` status commands. Resolve app names to a single exact name, slug, or ID before mutating; ambiguous prefixes fail.
3. Before deploying new or changed source, inspect the repository and detected install/build/start plan: deployment executes those commands on the engine host. Then make the smallest requested change. Report side effects that matter: deployment/restart, public exposure, storage deletion, or changed secrets.
4. Verify the result with the matching status/info command. For a deployment use `selfhost deploy <app> --wait` or `selfhost apps add ... --wait`, then check app status, URL, and logs if it failed.

Do not print secret values into chat, logs, or command output. `env list` masks secrets by default; avoid `--reveal` and `env get` for secrets unless the user specifically needs the value. Treat tokens and one-time invite/setup codes as credentials. Do not rotate credentials or remove data just to troubleshoot.

Read [references/cli-workflows.md](references/cli-workflows.md) for command recipes, deploy/add behavior, databases, exposure, and command catalog. Read [references/concepts.md](references/concepts.md) to understand the engine, daemon, supervisor, and how your apps are run.
