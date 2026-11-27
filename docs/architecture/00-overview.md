# 00 — Overview

## Purpose

SelfHost Helper lets **non-developers** self-host apps written in **any language and framework** — on their own computer
or on a server — and lets small teams manage those apps together.

## Goals

1. **Zero-knowledge start:** a user who has never opened a terminal can run an app from a folder or a Git link.
2. **Any stack:** Node (npm/pnpm/bun), Python, Java, .NET/C#, Go, PHP, Ruby, Rust, static sites, Dockerfiles, Compose…
   — frontends, backends, workers and databases.
3. **Anywhere:** the same engine on Windows, macOS and Linux; desktop or headless server.
4. **Reliable:** apps keep running across engine updates, crashes and reboots.
5. **Secure by default:** nothing exposed to the network unless the owner chooses to; every action authorized and audited.
6. **Teams:** an owner, members, fully custom roles.
7. **Everything v0 did**, rebuilt properly (see [16-v0-feature-parity](16-v0-feature-parity.md)).

## Non-goals (V1)

- A hosted SaaS or central account service (ADR-0004).
- A relay for NAT traversal (ADR-0020) — Cloudflare Tunnel / Tailscale instead.
- Third-party plugins (ADR-0011).
- A browser-based client (ADR-0003).
- Workspaces spanning more than one daemon.

## Glossary

| Term | Meaning |
|---|---|
| **Daemon** | The engine. A background program on a machine that hosts projects and exposes a secured API. |
| **Client** | The installed desktop app. Connects to one or more daemons. |
| **Workspace** | The tenant. In V1, exactly one per daemon. Owned by one user; has members and roles. |
| **Project** | A user's app as a whole (e.g. "My Shop"). Contains one or more services. |
| **Service** | One runnable unit inside a project (frontend, API, worker, database). |
| **Source** | Where a service's code comes from: local folder, Git repository, or image. |
| **Plan** | A driver-agnostic description of how to build and run a service, produced by a detector. |
| **Deployment** | One attempt to build + run a specific version of a service with a specific plan. |
| **Driver** | Executes plans: native, Docker, Kubernetes. |
| **Supervisor** | Small process that owns native app processes so they survive daemon restarts. |
| **Detector** | Plugin that recognizes a stack and produces a plan. |
| **Provider** | Plugin integrating external systems: tunnels, domains/TLS, git hosts, notifications, exporters. |
| **Capability** | A host ability (e.g. `git`, `docker.engine`, `gh.authenticated`) discovered by the toolchain module. |
| **Principal** | Whoever performs an action: a user (via a device), or the system. |

## System context

```mermaid
flowchart LR
    U1([Owner]) --> C1[Client app<br/>Electron]
    U2([Team member]) --> C2[Client app<br/>Electron]

    C1 -- named pipe / unix socket --> D1[Daemon<br/>home PC]
    C1 -- HTTPS/WSS pinned --> D2[Daemon<br/>VPS]
    C2 -- via Tailscale / CF Tunnel --> D1
    C2 -- HTTPS/WSS pinned --> D2

    D1 --> A1[[User apps<br/>native processes]]
    D2 --> A2[[User apps<br/>Docker / Kubernetes]]

    D1 & D2 -. optional .-> EXT[(Grafana / Loki /<br/>Prometheus / OTLP)]
    D1 & D2 -. opt-in .-> PH[(PostHog<br/>maintainer analytics)]
    C1 & C2 -. opt-in .-> PH
    D1 & D2 --> GH[(GitHub / Git hosts)]
    D1 & D2 --> CF[(Cloudflare Tunnel)]
```

## Containers

```mermaid
flowchart TB
    subgraph Client["Client (Electron)"]
        R[Renderer<br/>TanStack Start SPA]
        M[Main process<br/>connection broker, keychain,<br/>tray, updater]
        R <-- typed IPC / MessagePort --> M
    end

    subgraph Host["Daemon host"]
        D[Daemon<br/>NestJS + oRPC]
        S[Supervisor<br/>native processes]
        DB[(SQLite or Postgres)]
        FS[(Log segments,<br/>metrics, backups,<br/>managed tools)]
        D <-- versioned IPC --> S
        D --> DB
        D --> FS
        S --> FS
        S --> P[[App processes]]
        D --> DK[[Docker engine]]
        D --> K8[[Kubernetes API]]
    end

    M <-- HTTP + WS over pipe or TLS --> D
```

## Key flows (summary)

- **Add an app:** client → `projects.create(source)` → daemon clones/reads source → detectors produce a plan → user
  confirms (or tweaks) → deployment job: install runtime → build → start via driver → health check → status events
  stream to clients.
- **Daemon update:** new daemon binary starts → reconnects to supervisor → reconciles running apps → clients reconnect.
  Apps never stop.
- **Team member joins:** owner creates invite → member's client redeems it → account + device created on that daemon →
  roles applied.

Each flow is detailed in the corresponding document.
