# Open questions

Things not yet decided. When one is resolved, record it in an ADR and remove it from here.

| # | Question | Options / notes | Blocks |
|---|---|---|---|
| 1 | **Domains & HTTPS for user apps** — built-in reverse proxy? | Caddy as a managed tool (automatic HTTPS) vs. built-in Node proxy vs. only tunnels in V1 | network module, exposures |
| 2 | **CLI name** | `shh` (short, memorable; check conflicts) vs `selfhost` vs `shhelper` | cli, docs |
| 3 | **Databases as services** — offer one-click Postgres/MySQL/Redis for user projects? | Docker-only at first, or managed native binaries too | detection, drivers, samples |
| 4 | **Daemon packaging** | Node SEA single binary vs. bundled Node runtime folder; native addons with SEA | release pipeline |
| 5 | **Git push-to-deploy** for user apps (webhooks, polling, preview deploys) | Needs public reachability for webhooks; polling works everywhere | deployments, github provider |
| 6 | **Resource limits UI** (CPU/memory caps per service) | Native support differs per OS (Job Objects / cgroups / none on macOS) | drivers, UI |
| 7 | **Log storage format** | NDJSON + zstd segments vs. SQLite FTS per service | observability |
| 8 | **License for V1** | Keep ISC vs. move to MIT/Apache-2.0/AGPL | repo |
| 9 | **Client multi-window** — open several daemons/projects in separate windows? | Nice for power users; complicates state | client |
| 10 | **Sample apps location** | In this monorepo (`/samples`) vs. separate repo pulled at runtime | onboarding, CI |
| 11 | **i18n**: which languages after English? | Arabic (RTL support needed in `packages/ui`)? | ui |
| 12 | **Postgres for the daemon itself on desktop** — ever? | Probably never on desktop; only server | db |
