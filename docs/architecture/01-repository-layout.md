# 01 — Repository layout

Monorepo: pnpm workspaces + Turborepo, TypeScript strict (ADR-0005).

```
selfhost-helper/
├─ apps/
│  ├─ daemon/            NestJS daemon (the engine)
│  ├─ supervisor/        shh-supervisor: owns native app processes (ADR-0013)
│  ├─ client/            Electron shell (main + preload)
│  ├─ client-ui/         TanStack Start SPA rendered inside the client
│  └─ cli/               `shh` command-line tool (pairing, status, server admin)
├─ packages/
│  ├─ contracts/         oRPC contracts, Zod schemas, domain events, permission registry,
│  │                     telemetry event catalogue, error codes — shared by everyone
│  ├─ domain/            Pure domain types + logic (no I/O): plans, permission math, state machines
│  ├─ db/                Drizzle schemas (sqlite/ + pg/), migrations, repository interfaces + impls
│  ├─ plugin-sdk/        Detector / Driver / Provider interfaces + test kits
│  ├─ supervisor-protocol/  Versioned daemon⇄supervisor IPC messages
│  ├─ ui/                Design system: Tailwind v4 + Radix components, icons, tokens
│  ├─ client-sdk/        Typed oRPC client + stream helpers used by client-ui
│  ├─ native/            N-API addon(s): Windows Job Objects, etc. (prebuilt per OS/arch)
│  ├─ config/            Shared tsconfig, eslint, prettier, vitest presets
│  └─ testing/           Fixtures, fake drivers, test daemon harness
├─ plugins/
│  ├─ detectors/
│  │  ├─ node/  python/  java/  dotnet/  go/  php/  ruby/  rust/  static/
│  │  └─ dockerfile/  compose/  procfile/
│  ├─ drivers/
│  │  ├─ native/  docker/  kubernetes/
│  └─ providers/
│     ├─ cloudflare-tunnel/  tailscale/  github/  git-generic/
│     ├─ domains-caddy/      (proposed, see open questions)
│     ├─ exporters-otlp/  exporters-prometheus/
│     └─ notifications/      (email, webhook, Discord, …)
├─ samples/              Sample apps used by onboarding and as E2E fixtures (ADR-0021)
├─ docs/                 Architecture docs + ADRs
├─ scripts/              Repo tooling (release, install scripts)
└─ .github/workflows/    CI/CD (see 14-ci-cd)
```

## Dependency rules

Enforced with lint rules (e.g. `eslint-plugin-boundaries` / dependency-cruiser) in CI.

```mermaid
flowchart BT
    domain[packages/domain] --> contracts[packages/contracts]
    db[packages/db] --> domain
    sdk[packages/plugin-sdk] --> domain
    plugins[plugins/*] --> sdk
    daemon[apps/daemon] --> db & sdk & plugins & contracts
    supervisor[apps/supervisor] --> sp[packages/supervisor-protocol]
    daemon --> sp
    csdk[packages/client-sdk] --> contracts
    cui[apps/client-ui] --> csdk & ui[packages/ui]
    client[apps/client] --> csdk
    cli[apps/cli] --> csdk
```

(Arrows point from dependent to dependency.)

- `contracts` and `domain` have **no I/O dependencies** (no Node APIs, no DB, no Nest) — they run in the renderer too.
- Nothing in `apps/client*` may import from `apps/daemon`, `packages/db` or `plugins/*`.
- `plugins/*` may not import each other or the daemon; they get everything through `plugin-sdk` interfaces.
- `apps/supervisor` depends on almost nothing (small, stable, rarely released).

## Tooling

| Concern | Tool |
|---|---|
| Package manager | pnpm (with `packageManager` pinned, Corepack) |
| Orchestration / cache | Turborepo |
| Language | TypeScript (strict, `moduleResolution: bundler`/`nodenext` per package) |
| Lint / format | ESLint (flat config) + Prettier |
| Unit / integration tests | Vitest |
| E2E | Playwright (Electron) |
| Versioning | Changesets |
| Bundling daemon/CLI | tsdown or esbuild → single-file + Node SEA / packaged binary (see 13) |
| Client packaging | electron-builder |
