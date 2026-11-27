# ADR-0016: OpenTelemetry-based exporters from day one; PostHog for maintainer analytics

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Two different audiences need observability:

1. **Users** need logs, metrics and health of *their apps* (built-in) and may want to ship them to Grafana, Loki,
   Prometheus, etc.
2. **We, the maintainers**, need to know whether SelfHost Helper itself works: crashes, failed detections, failed
   installs, feature usage.

## Decision

**User-facing observability (built in):**

- The daemon stores app logs (segment files) and metrics (tiered time series) locally with configurable retention
  (defaults: logs 7 days, metrics 30 days with downsampling). See [12-observability](../architecture/12-observability.md).
- **Exporters from day one:** a Prometheus-compatible `/metrics` endpoint (pull) and **OpenTelemetry OTLP** export
  (push) for logs, metrics and traces — covering Grafana, Loki, Tempo, and any OTLP backend.

**Maintainer analytics: PostHog.**

- Used for product analytics, error tracking and feature-health signals for the client and the daemon.
- **Privacy rules (non-negotiable):**
  - Asked at onboarding; can be changed anytime. Daemon telemetry follows its owner's setting.
  - `DO_NOT_TRACK=1` and `SELFHOST_TELEMETRY=0` disable it unconditionally.
  - Anonymous install ID only. **Never** send: file paths, project names, repo URLs, env vars, logs, IPs (IP capture
    disabled), hostnames, usernames.
  - Every event is defined in a typed **event catalogue** in `packages/contracts`; sending an undeclared event is
    impossible by type. The catalogue is published in the docs.
  - Error reports are scrubbed of paths and user content before sending.

## Consequences

- Users can plug into their existing monitoring without us building dashboards for every tool.
- We get real-world reliability data, which an open-source tool for non-developers badly needs, without collecting
  user data.
