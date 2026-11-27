# 07 — Identity & permissions

## Identity (ADR-0008)

```mermaid
sequenceDiagram
    participant O as Owner client
    participant D as Daemon
    participant M as Member client
    Note over D: first start → owner setup code
    O->>D: auth.redeemSetup(code, deviceInfo)
    D-->>O: user + device + refresh token
    O->>D: members.invite({roles, expiresIn})
    D-->>O: invite code / link
    O-->>M: shares link (out of band)
    M->>D: auth.redeemInvite(code, deviceInfo, displayName)
    D-->>M: user + device + refresh token
    M->>D: auth.refresh(refreshToken)
    D-->>M: access token (≈10 min) + rotated refresh token
```

- Owner is a workspace property (`workspace.ownerUserId`). Ownership can be transferred to another member.
- A user can pair multiple devices; each is listed and revocable.

## Permissions (ADR-0009)

### Representation

```ts
// packages/contracts/src/permissions.ts  (append-only!)
export const Permission = {
  VIEW_WORKSPACE:        1n << 0n,
  ADMINISTRATOR:         1n << 1n,
  MANAGE_WORKSPACE:      1n << 2n,
  MANAGE_MEMBERS:        1n << 3n,
  MANAGE_ROLES:          1n << 4n,
  VIEW_AUDIT_LOG:        1n << 5n,
  // projects & services
  PROJECT_VIEW:          1n << 10n,
  PROJECT_CREATE:        1n << 11n,
  PROJECT_EDIT:          1n << 12n,
  PROJECT_DELETE:        1n << 13n,
  SERVICE_CONTROL:       1n << 14n,   // start/stop/restart
  SERVICE_DEPLOY:        1n << 15n,
  SERVICE_EDIT_COMMANDS: 1n << 16n,   // dangerous: arbitrary commands
  ENV_VIEW:              1n << 17n,   // non-secret values
  ENV_EDIT:              1n << 18n,
  SECRETS_READ:          1n << 19n,   // dangerous
  LOGS_VIEW:             1n << 20n,
  METRICS_VIEW:          1n << 21n,
  // code
  FILES_READ:            1n << 25n,
  FILES_WRITE:           1n << 26n,   // dangerous
  GIT_READ:              1n << 27n,
  GIT_WRITE:             1n << 28n,
  TERMINAL_OPEN:         1n << 29n,   // dangerous
  // network
  EXPOSURE_VIEW:         1n << 35n,
  EXPOSURE_MANAGE:       1n << 36n,
  // operations
  BACKUPS_MANAGE:        1n << 40n,
  SCHEDULES_MANAGE:      1n << 41n,
  RUNTIMES_MANAGE:       1n << 42n,   // dangerous
  TOOLS_MANAGE:          1n << 43n,   // dangerous
  NOTIFICATIONS_MANAGE:  1n << 44n,
  DAEMON_UPDATE:         1n << 45n,
} as const;
```

Gaps between groups leave room for related additions. Bit positions are frozen once released.

### Effective permissions

```
base       = OR(role.permissions for role in member.roles)
if owner or (base & ADMINISTRATOR): return ALL

for project P:
  roleAllow  = OR(override.allow for overrides on P targeting member's roles)
  roleDeny   = OR(override.deny  for overrides on P targeting member's roles)
  eff        = (base & ~roleDeny) | roleAllow
  memberOv   = override on P targeting this member (if any)
  eff        = (eff & ~memberOv.deny) | memberOv.allow
```

Computed in `packages/domain` (pure, shared with the client for UI hints); enforced only on the daemon.

### Default roles (seeded, editable)

| Role | Intent |
|---|---|
| **Admin** | `ADMINISTRATOR` |
| **Developer** | View + control + deploy + env edit + logs/metrics + files read/write + git — *not* terminal, secrets, runtimes/tools |
| **Operator** | View + control + logs/metrics + exposures + backups |
| **Viewer** | View, logs, metrics |

### Role hierarchy rules

- Roles have a `position`; a member may only assign, edit or delete roles **below** their highest role.
- A member may only grant bits they themselves hold.
- The owner is above all roles.
