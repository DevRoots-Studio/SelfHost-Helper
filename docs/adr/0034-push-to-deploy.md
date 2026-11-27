# ADR-0034: Push-to-deploy via `git ls-remote` polling, with optional webhooks

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Services with a Git source should update when the user pushes. Webhooks need the daemon to be reachable from the
internet (often not true for home PCs). Polling the GitHub REST API consumes rate limit (5,000 requests/hour per token).

## Decision

- **Default: polling with `git ls-remote`** for the tracked branch. It uses the Git protocol (not the REST API, so no API
  rate limit) and transfers only ref names and commit IDs.
  - Default interval **5 minutes**, configurable per service (min 1 minute), with jitter so many services don't poll at
    the same instant; repositories shared by several services are polled once.
  - "Check now" button; exponential backoff on errors; polling pauses for services set to manual.
- **Optional: webhooks** when the daemon is reachable (domain via Caddy or a tunnel): the GitHub provider can register a
  webhook (HMAC-verified secret). With an active webhook, polling slows to a long safety interval (e.g. 1 hour).
- A new commit triggers a deployment (ADR-0023 job) according to the service's policy: **auto-deploy**, or **notify and
  wait for approval**.

## Consequences

- Works everywhere, including behind NAT, with negligible cost.
- Deploy latency up to the poll interval unless webhooks are configured.
- Preview deployments for pull requests are out of scope for V1.
