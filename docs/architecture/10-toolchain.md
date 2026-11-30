# 10 — Toolchain

The daemon must "know the host" and behave well when tools are missing (ADR-0015).

## Capability map

```ts
interface Capability {
  id: string;                 // "git", "gh", "gh.authenticated", "docker.engine", "kubectl", "k8s.context",
                              // "cloudflared", "tailscale", "tailscale.up", "runtime.node", "pm.pnpm", "ripgrep", …
  state: "available" | "degraded" | "missing" | "error";
  source?: "system" | "managed";
  path?: string;
  version?: string;
  detail?: string;            // human-readable reason
  fixes: FixAction[];         // install-managed | sign-in | start-service | open-docs | configure
  checkedAt: number;
}
```

Features and plugins declare requirements:

```ts
const gitPushFeature = feature("git.push", {
  requires: ["git"],
  optional: ["gh.authenticated"],   // enables "create repo / PR" extras
});
```

The client renders feature state from this — never a dead button.

## Probing

- **Fast probe** at startup (presence + version via `--version`, parallel, short timeouts).
- **Deep probe** in background (auth status, daemon reachability: `gh auth status`, `docker info`,
  `kubectl version` against context, `tailscale status --json`).
- **Re-probe** on demand ("Check again"), after a fix action, and periodically (cheap checks only).
- PATH resolution uses the daemon's environment **plus** well-known install locations per OS (agents started at login may
  have a reduced PATH — a classic cause of "git not found" on macOS/Linux).

## Tool execution wrapper

All external commands go through one `ToolRunner`:

- argument arrays only; no shell interpolation;
- timeouts + cancellation via `AbortSignal`;
- output size caps; streaming for long operations (clone, install);
- structured errors (`exitCode`, stderr tail, classified cause: not-found, auth-required, network, permission);
- non-interactive env (`GIT_TERMINAL_PROMPT=0`, `GH_PROMPT_DISABLED=1`, `CI=1` where appropriate) so nothing hangs
  waiting for input;
- credential injection through helpers (git credential helper backed by daemon secrets) — never tokens in URLs or args.

## Managed tools

| Tool | Managed copy? | Notes |
|---|---|---|
| ripgrep | Yes (bundled) | Search |
| cloudflared | Yes (download) | Tunnels |
| git | Windows: portable Git download; macOS/Linux: guide to system install | Fallback isomorphic-git (read-only) |
| gh | Optional download | Fallback: GitHub REST via token / device flow |
| runtimes | Yes | Node, Python, Java (Temurin), .NET, Go, Ruby, PHP, Rust … via runtimes module |
| docker | No (guide only) | Too invasive to manage |
| kubectl | Optional download | Or use the K8s API directly from the daemon |
| tailscale | No (guide only) | System service |

Managed downloads: official sources, HTTPS, checksum verification, stored under `<dataDir>/tools`, never added to global PATH.

## Git & GitHub specifics

- Prefer system `git` when present (user's config/credentials work as expected); respect `safe.directory` issues by
  detecting the "dubious ownership" error and offering a one-click fix scoped to that repository.
- GitHub: if `gh` is installed and authenticated, use it for auth tokens and repo listing; otherwise offer device-flow
  sign-in stored in daemon secrets. Clone private repos through the credential helper.
