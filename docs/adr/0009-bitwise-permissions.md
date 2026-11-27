# ADR-0009: Custom roles on BigInt bitwise permissions

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Workspaces have an owner and members. Requirements: **fully custom roles**, compact representation (one number = a
user's whole permission set), fast checks, and per-project exceptions.

## Decision

- Each permission is one bit in a **`bigint`** (never JS `number`: JavaScript bitwise operators truncate to 32 bits).
- A single append-only **permission registry** in `packages/contracts` maps names to bit positions. Bits are **never
  renumbered or reused**; removed permissions become reserved. A snapshot test guards the registry.
- **Roles** are workspace-defined: `{ id, name, color, position, permissions: bigint }`. Default roles are seeded
  (Admin, Developer, Viewer) but are ordinary editable roles.
- A member's base permissions = bitwise OR of their roles.
- **Per-project overrides** (per role or per member): `{ allow: bigint, deny: bigint }`.
  Effective = `((base & ~roleDeny) | roleAllow) & ~memberDeny | memberAllow`.
- `OWNER` is not a bit — it is a property of the workspace (exactly one owner) and bypasses all checks. The
  `ADMINISTRATOR` bit grants everything except ownership transfer and workspace deletion.
- Role hierarchy: a member can only manage roles positioned below their highest role and can only grant bits they hold.
- **Storage and wire format:** decimal string (`"1099511627776"`), in both SQLite and Postgres (avoids Postgres's 63-bit
  `bigint` ceiling and dialect differences). Parsed to `bigint` at the boundary.
- Every oRPC procedure **declares** its required permission(s); a single guard enforces it. Procedures without a
  declaration fail the build (lint/test).

## Consequences

- One integer comparison per check; roles are arbitrarily customizable.
- The registry is a compatibility surface between client and daemon versions — the client must tolerate unknown bits.
- Dangerous capabilities (terminal, file write, env/secret read, member management) are separate bits so they can be
  withheld individually.

See [07-identity-and-permissions](../architecture/07-identity-and-permissions.md) for the initial bit list.
