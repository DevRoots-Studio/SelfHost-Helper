# 12 — Observability

Two separate concerns (ADR-0016): **users observing their apps**, and **maintainers observing SelfHost Helper**.

## A. User apps

### Logs

- Written by the supervisor (native) or collected from Docker/K8s by the driver into per-service **segment files**:
  `logs/<serviceId>/<yyyymmdd>-<seq>.ndjson(.zst)`; each line `{ts, stream: stdout|stderr|system, text, deploymentId}`.
- A small sidecar index per segment (first/last timestamp, byte offsets every N lines) → fast seek by time/cursor.
- Retention per project (default **7 days** or a size cap), enforced by a scheduled job.
- Client tail: backfill from cursor + live stream; search within a time range; ANSI colors preserved; secret values masked.
- "System" lines (deploy steps, restarts, health changes) are interleaved so users see *why* something happened.

### Metrics

- Samples per service every 5 s: CPU %, memory RSS, process count, IO, network (where available), restarts, HTTP health
  latency.
- **Tiered storage:** raw 5 s for 24 h → 1 min rollups for 7 days → 1 h rollups for 30+ days (configurable).
- Stored in DB tables (SQLite/Postgres) with rollup jobs; queried by the Resources view and overview tiles.

### Health checks

HTTP/TCP/process/command checks with interval/timeout/thresholds; state transitions emit events → notifications,
restart policy, status badges.

### Exporters (day one)

| Exporter | Mode | Covers |
|---|---|---|
| Prometheus | Pull: `/metrics` endpoint (auth: scoped token) | Grafana + Prometheus stacks |
| OTLP | Push: gRPC/HTTP to any OTLP endpoint | Logs (Loki via OTLP), metrics (Mimir/Prometheus), traces (Tempo) |

Configured per workspace (and optionally per project). Exporters live in `plugins/providers/exporters-*`.

The daemon itself is also instrumented with OpenTelemetry (its own spans/metrics), exportable the same way — useful for
server operators.

## B. Maintainer analytics — PostHog

- **Client** and **daemon** both report through a `telemetry` module using a typed event catalogue in `contracts`.
- Consent: asked during onboarding; daemon follows its owner's choice; `DO_NOT_TRACK=1` / `SELFHOST_TELEMETRY=0` always win.
- Anonymous install ID (random UUID per client install / per daemon); no person profiles; IP capture disabled.
- **Allowed** data: app/daemon version, OS/arch, driver used, detector id + success/failure, feature used, durations,
  error codes, scrubbed stack traces.
- **Forbidden** data (enforced by types + scrubbing tests): paths, project/service names, repo URLs, env keys/values,
  log content, hostnames, usernames, emails.
- Feature flags from PostHog are **not** used to gate core functionality (self-hosted users may block PostHog).

### Example events

| Event | Properties |
|---|---|
| `detection_completed` | `detector`, `confidence_bucket`, `ms`, `result: matched|none|multiple` |
| `deployment_finished` | `driver`, `detector`, `result`, `error_code?`, `duration_bucket` |
| `runtime_install_finished` | `runtime`, `os`, `result` |
| `capability_missing_shown` | `capability`, `fix_offered` |
| `onboarding_step` | `step`, `action: completed|skipped` |
| `v0_import_finished` | `projects_bucket`, `result` |
