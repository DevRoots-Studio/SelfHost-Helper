# ADR-0030: Resource limits only for containerized services; accurate metrics everywhere

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Users need to stop one app from starving the machine. Hard CPU/memory limits are reliable with containers (Docker,
Kubernetes) but inconsistent for plain OS processes (Windows Job Objects and Linux cgroups can do it; macOS cannot;
"watchdog" emulation is imprecise and can surprise users by restarting apps).

## Decision

- **Limits (CPU, memory) are a feature of containerized services only** — Docker and Kubernetes drivers, where they map
  to native container limits (`--memory`, `--cpus` / `resources.limits`).
- For **native** services the limits controls are **not available**; the UI shows them disabled with the reason
  ("Resource limits require running this service in Docker or Kubernetes") and a fix action to switch drivers when Docker
  is available.
- **Metrics must be accurate for every driver**, because users rely on them to decide whether limits/containers are
  needed:
  - Native: whole **process tree** accounting, not just the root PID — Windows Job Object accounting; Linux cgroup v2
    stats when the service runs in its own scope, otherwise `/proc` tree aggregation; macOS process-tree aggregation via
    `proc_pid_rusage`.
  - Docker: container stats API.
  - Kubernetes: metrics-server (`metrics.k8s.io`); if missing, the capability map flags it and the UI says usage is
    unavailable instead of showing zeros.
  - CPU shown as % of one core **and** % of the machine; memory as working set/RSS with the limit line drawn when set.
  - Missing or uncertain data is shown as "unknown", never as 0.

## Consequences

- Simple, honest behaviour: limits are exactly what the container runtime enforces.
- Users who need limits on a desktop without Docker are guided to install Docker.

## Alternatives considered

- **Hard limits on Windows/Linux native + watchdog elsewhere** (earlier proposal) — rejected: inconsistent across OSs
  and surprising restarts.
