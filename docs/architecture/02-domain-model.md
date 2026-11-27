# 02 — Domain model

All tenant-owned entities carry `workspaceId` (ADR-0004). IDs are UUIDv7, timestamps epoch ms (ADR-0024).

```mermaid
erDiagram
    WORKSPACE ||--o{ MEMBER : has
    WORKSPACE ||--o{ ROLE : defines
    WORKSPACE ||--o{ PROJECT : contains
    WORKSPACE ||--o{ CATEGORY : groups
    USER ||--o{ MEMBER : "is"
    USER ||--o{ DEVICE : pairs
    MEMBER }o--o{ ROLE : assigned
    PROJECT }o--o| CATEGORY : in
    PROJECT ||--o{ SERVICE : has
    PROJECT ||--o{ PERMISSION_OVERRIDE : restricts
    SERVICE ||--|| SOURCE : from
    SERVICE ||--o{ DEPLOYMENT : history
    SERVICE ||--o{ ENV_VAR : configures
    SERVICE ||--o{ EXPOSURE : exposed-by
    SERVICE ||--o{ HEALTH_CHECK : monitored-by
    DEPLOYMENT ||--|| PLAN : uses
    SERVICE ||--o{ BACKUP : has
    WORKSPACE ||--o{ AUDIT_EVENT : records
    WORKSPACE ||--o{ JOB : runs
```

## Core entities

### Workspace
`id, name, ownerUserId, settings (json), createdAt`. One per daemon in V1.

### User / Device / Member
- **User** — identity on this daemon: `id, displayName, avatar, email? , totpSecret? , createdAt`.
- **Device** — a paired client installation: `id, userId, name, platform, publicKey?/refreshTokenHash, lastSeenAt, revokedAt`.
- **Member** — a user's membership in a workspace: `workspaceId, userId, nickname?, joinedAt`, many-to-many with roles.

### Role / PermissionOverride
See [07-identity-and-permissions](07-identity-and-permissions.md).

### Category
Sidebar grouping (from v0): `id, name, order, icon?`.

### Project
The user-facing "app": `id, name, slug, description, icon, categoryId, order, tags, createdAt`.
A project groups **services** that belong together (e.g. web + api + postgres) and shares a private network/env scope.

### Service
`id, projectId, name, kind (web|api|worker|database|static|other), driver (native|docker|kubernetes), sourceId,
planOverrides (json), restartPolicy, autoStart, resourceLimits, order`.

### Source
`type: localPath | git | image | sample`, plus: `path` / `repoUrl, branch, subdir, credentialRef` / `imageRef`.
Git sources can follow a branch (pull on demand or on schedule).

### Plan (value object, produced by detectors)
```ts
interface Plan {
  detector: string;            // "node", "python", …
  confidence: number;          // 0..1
  runtime?: { name: string; version: string; source: "managed" | "system" | "image" };
  packageManager?: string;     // npm | pnpm | bun | pip | uv | poetry | maven | gradle | dotnet | go | …
  install?: Step[];            // e.g. ["pnpm install --frozen-lockfile"]
  build?: Step[];
  start: Step;                 // the long-running command
  workdir: string;
  ports: { name: string; container?: number; protocol: "http" | "tcp" }[];
  env: { key: string; required: boolean; default?: string; secret: boolean; description?: string }[];
  healthCheck?: HealthCheckSpec;
  staticOutput?: string;       // for static sites served by the daemon/proxy
  notes: string[];             // human-readable explanations shown to the user
}
```

### Deployment
`id, serviceId, number, trigger (manual|autostart|git|import), sourceRevision, plan (frozen copy), state, startedAt,
finishedAt, error?`. State machine:

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> preparing: runtime/tools ensured
    preparing --> building
    building --> starting
    starting --> running: health ok
    starting --> failed
    building --> failed
    preparing --> failed
    running --> stopping
    stopping --> stopped
    running --> crashed: exit / health fail
    crashed --> starting: restart policy
    failed --> [*]
    stopped --> [*]
```

### Service runtime status (separate from deployment history)
`stopped | starting | running | degraded | crashed | stopping | unknown`, plus current PIDs/containers, ports, uptime.

### EnvVar / Secret
`serviceId | projectId (shared), key, value (encrypted if secret), secret: boolean`. Secrets are write-only through the
API unless the caller has `SECRETS_READ`.

### Exposure
How a service is reachable from outside: `type: cloudflare-quick | cloudflare-named | tailscale | domain | port`,
config, `autoStart`, state, public URL.

### HealthCheck
`type: http | tcp | process | command`, interval, timeout, thresholds.

### Backup
Service data/config snapshot: `id, serviceId?, scope (config|data|full), location, size, createdAt, trigger`.

### Job
See ADR-0023.

### AuditEvent
`id, workspaceId, principal (userId+deviceId|system), action, target, metadata, ip?, at`.

### UI state (per user)
Overview tile layouts, editor state (last opened file, tabs), sidebar collapse — stored per user per project on the
daemon so they follow the user across devices.
