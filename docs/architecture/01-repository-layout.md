# 01 — Repository layout

Monorepo: pnpm workspaces + Turborepo, TypeScript strict (ADR-0005).

```
selfhost-helper/
├─ apps/
│  ├─ daemon/            NestJS daemon (the engine)
│  ├─ supervisor/        selfhost-supervisor: owns native app processes (ADR-0013)
│  ├─ client/            Electron shell (main + preload)
│  ├─ client-ui/         TanStack Start SPA rendered inside the client
│  ├─ mobile/            Android app: a Capacitor shell around client-ui (ADR-0061)
│  └─ cli/               `selfhost` command-line tool (pairing, status, server admin)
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
│     ├─ domains-caddy/      (ADR-0025)
│     ├─ exporters-otlp/  exporters-prometheus/
│     └─ notifications/      (email, webhook, Discord, …)
├─ samples/              Sample apps used by onboarding and as E2E fixtures (ADR-0021)
├─ docs/                 Architecture docs + ADRs
├─ scripts/              Repo tooling (release, install scripts)
└─ .github/workflows/    CI/CD (see 14-ci-cd)
```

## Source layout inside a package

No flat `src/` folders: sources are grouped by concern, and only entry points sit at the root of `src/`
(`index.ts` barrels, `main.ts`, `app.module.ts`). Tests live next to the file they test (`x.ts` + `x.test.ts`).

| Package | Folders |
| --- | --- |
| `packages/contracts` | `api/` (contract, meta, version, `routers/<router>.ts`), `permissions/`, `platform/` |
| `packages/db` | `schema/` (one file per dialect + parity test), `core/` (connection, store, ids), `queries/<area>.ts`, `testing/` |
| `packages/domain` | one folder per domain area: `authz/`, `team/`, `deploy/`, … |
| `packages/client-sdk` | `daemon/` (typed client), `broker/` (the page's side: contract, client), `broker-host/` (the app's side: sessions, joining, streams; used by `apps/client` and `apps/mobile`), `node/` (pipe transport, Node-only) |
| `apps/daemon` | `core/` (bootstrap, config, listener, instance lock), `database/`, `gateway/` (access gate, request context), `modules/<feature>/` (`*.module.ts`, `*.service.ts`, `controllers/` once there is more than one), `testing/` |
| `apps/client` | `window/` (protocol, CSP), `preload/`, `ipc/`, `broker/` (connections, sessions, vault) |
| `apps/client-ui` | `routes/` (file-based), `features/<feature>/`, `components/`, `lib/` |
| `apps/mobile` | `src/`: `broker/` (saved workspaces, setup), `http/` (fetch over the native client), `device/`; `android/`: the Gradle project, its Java grouped the same way (`http/`, `storage/`, `device/`) |
| `apps/cli` | `commands/<command>.ts` |
| `apps/landing` | `routes/`, `sections/<section>.tsx` (one per page section), `content/` (copy and links), `components/`, `lib/` (motion, scrolling) |
| `apps/landing-simple` | `routes/`, `sections/<section>.tsx`, `content/` (copy and links), `components/` (`house/` the roof and the bars, `rooms/`, `clouds/`), `lib/`, `styles/` |

When a folder grows past a handful of files or mixes concerns, split it further.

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
    mobile[apps/mobile] --> csdk
    mobile -. ships the build of .-> cui
    cli[apps/cli] --> csdk
```

(Arrows point from dependent to dependency.)

- `contracts` and `domain` have **no I/O dependencies** (no Node APIs, no DB, no Nest) — they run in the renderer too.
- Nothing in `apps/client*` or `apps/mobile` may import from `apps/daemon`, `packages/db` or `plugins/*`.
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
