# ADR-0028: App logs stored as compressed segment files

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Apps can be very chatty. Logs must survive daemon restarts (the supervisor writes them while the daemon is down), be
seekable by time, and be cheap to keep for days.

## Decision

- Logs are stored per service as **NDJSON segment files**: `logs/<serviceId>/<yyyymmdd>-<seq>.ndjson` while active,
  compressed with **zstd** (`.ndjson.zst`) when rotated (by size or time).
- Each segment has a small sidecar **index** (first/last timestamp, byte/line offsets every N lines) for fast seeking.
- Writers: the supervisor (native driver) or the driver's log collector (Docker/K8s). Readers: the daemon's log service.
- Retention per project (default 7 days or a size cap) enforced by a scheduled job.
- Search is a streaming scan over the selected time range (decompressing segments on the fly), not a full-text index.

## Consequences

- The database stays small; logs don't bloat backups unless explicitly included.
- No full-text index in V1; time-ranged scanning is fast enough for per-service logs. Exporters (ADR-0016) cover heavy
  log analytics.
