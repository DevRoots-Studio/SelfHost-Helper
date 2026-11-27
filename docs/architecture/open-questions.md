# Open questions

Things not yet decided. When one is resolved, record it in an ADR and remove it from here.

| # | Question | Options / notes | Blocks |
|---|---|---|---|
| 4 | **Daemon packaging** | Node SEA single executable vs. folder with bundled Node runtime (native addons: node-pty, Job Objects, SQLite) | release pipeline |
| 5 | **Git push-to-deploy** for user apps | `git ls-remote` polling (no API rate limits) vs. webhooks (need public reachability) vs. both | deployments, github provider |
| 8 | **License for V1** | User wants: free to use and modify, but nobody may make money from it. Candidates: PolyForm Noncommercial, PolyForm Shield, FSL (Functional Source License) | repo |
| 10 | **Sample apps location** | Assumed: in this monorepo (`/samples`), tested in CI — confirm | onboarding, CI |
| 12 | **Postgres support for the daemon** | Earlier decision (ADR-0007): SQLite default + Postgres optional. Latest answer: "only SQLite, Postgres is overkill" — confirm whether Postgres is dropped entirely | db, ADR-0007 |

## Resolved

| Question | Resolution |
|---|---|
| Domains & HTTPS for user apps | ADR-0025 (Caddy) |
| CLI name | ADR-0026 (`selfhost`) |
| One-click databases | ADR-0027 (Docker only in V1) |
| Log storage format | ADR-0028 (compressed segment files) |
| Client multi-window | ADR-0029 (single window, single instance) |
| Resource limits | ADR-0030 (proposed) |
| Languages | English only |
