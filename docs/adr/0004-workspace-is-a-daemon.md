# ADR-0004: One daemon = one workspace; no central service (yet)

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

We want teams: a workspace with an owner and members who have permissions. A workspace spanning *several* daemons (and
users shared across daemons) needs a central coordinating service — identity broker, directory, relay — which we would
have to host and pay for. We do not want that cost now, but may want it later.

## Decision

- A **workspace is exactly one daemon**. The daemon is the identity authority for its workspace: users, roles,
  invitations, devices and the audit log are stored in that daemon's database.
- A user who belongs to several workspaces has a separate account on each daemon. The client stores one credential per
  daemon and presents them together.
- The data model is **multi-tenant ready** nonetheless: every tenant-owned row carries `workspace_id`, every action is
  performed by a `principal`, and every access check goes through the policy layer (ADR-0009). A daemon currently holds
  exactly one workspace.

## Consequences

- **Positive:** zero hosting cost for us; each daemon is fully self-sufficient and works offline; no single point of
  failure.
- **Negative:** no single sign-on across daemons; inviting the same person to 3 daemons is 3 invitations.
- **Future:** a hosted service can be added *above* daemons (identity federation, relay, multi-daemon workspaces) without
  changing the daemon's internal model — it becomes one more identity provider and one more transport.

## Alternatives considered

- **Central account service from day one** — rejected for cost and operational burden.
- **No users at all (single owner)** — rejected: teams are a V1 requirement.
