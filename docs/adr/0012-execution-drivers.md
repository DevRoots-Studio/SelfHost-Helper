# ADR-0012: Execution drivers: native, Docker, Kubernetes

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Non-developers on a laptop usually have no Docker; server users often prefer containers; some teams already run
Kubernetes. One execution model cannot serve all three.

## Decision

Three built-in drivers behind one `Driver` interface:

| Driver | Runs apps as | Best for | Notes |
|---|---|---|---|
| **native** (default) | OS processes with managed runtimes | Desktops, beginners | Needs the supervisor (ADR-0013); per-OS process control |
| **docker** | Containers (Docker Engine / Podman API) | Servers, reproducibility | Generates Dockerfile when the project has none |
| **kubernetes** | Deployments/Services/Ingress in a kubeconfig context | Teams with clusters | Builds image (local or registry), applies generated manifests |

- A service picks its driver; the daemon suggests one based on the host's capability map (ADR-0015).
- Plans from detectors are **driver-agnostic**; each driver translates the plan (e.g. native → spawn commands; docker →
  Dockerfile; k8s → image + manifests).
- Driver-specific escape hatches exist (custom Dockerfile, extra manifests), surfaced as "advanced".

## Consequences

- Every feature built on top (logs, stats, health, terminal/exec, env) must be expressible through the driver interface.
- Driver conformance tests: one suite run against all three drivers in CI (Docker on Linux runners, k8s via `kind`).
