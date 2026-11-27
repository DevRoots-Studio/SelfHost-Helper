# ADR-0030: Per-service CPU and memory limits (hard where possible, enforced elsewhere)

- **Status:** Proposed
- **Date:** 2026-11-27

## Context

Users need to stop one app from starving the machine. Operating systems differ in what they can enforce:

| Driver / OS | Memory | CPU |
|---|---|---|
| Docker / Kubernetes (all OS) | Hard limit | Hard limit |
| Native — Windows | Hard (Job Object memory limit) | Hard (Job Object CPU rate control) |
| Native — Linux with cgroups v2 | Hard (`memory.max`) | Hard (`cpu.max`) |
| Native — Linux without usable cgroups | No kernel limit | Priority only (`nice`) |
| Native — macOS | No kernel limit | Priority only (`nice` / `taskpolicy`) |

## Decision

One setting in the UI — **"Max memory"** and **"Max CPU"** per service — implemented in two modes:

1. **Hard limits** wherever the OS/driver supports them (table above).
2. **Enforced (soft) limits** everywhere else: the supervisor samples usage; on sustained memory over the limit it
   applies the configured action (**restart** by default, or stop / notify only); CPU over limit lowers process priority
   and notifies.

The UI states which mode applies on that host ("Hard limit" vs "Watched limit") so users aren't misled.

## Consequences

- The feature exists on every OS and driver, with honest labelling.
- Soft enforcement reacts within seconds, not instantly — an app can briefly exceed its limit.
