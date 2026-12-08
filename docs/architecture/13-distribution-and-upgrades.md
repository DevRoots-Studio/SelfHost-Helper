# 13 — Distribution & upgrades

## Artifacts

| Artifact | Platforms | Format |
|---|---|---|
| **Client** (bundles daemon + supervisor) | Windows x64/arm64, macOS x64/arm64, Linux x64/arm64 | NSIS (per-user, one-click), DMG (ad-hoc signed), AppImage / deb / rpm |
| **Daemon standalone** | Linux x64/arm64 (primary), Windows, macOS | Compiled folder: pinned Node + V8 bytecode + native addons + signed manifest (ADR-0032); tarball/zip |
| **Daemon container** | linux/amd64, linux/arm64 | `ghcr.io/devroots-studio/selfhost-helper-daemon` |
| **Install script** | Linux, macOS | `curl -fsSL … | sh` → installs daemon as system service, prints pairing info |
| **CLI** (`selfhost`) | all | Bundled with daemon; also standalone |

All releases ship SHA-256 checksums, SBOM, and GitHub provenance attestations (ADR-0018).

## Local daemon modes (ADR-0014)

| Mode | Windows | macOS | Linux | Admin? |
|---|---|---|---|---|
| Per-user agent (default) | Task Scheduler (at logon) | launchd user agent | `systemd --user` | No |
| Child of client | spawned by client | same | same | No |
| System service | Windows Service | launchd daemon | systemd unit | Yes |

## Updating

- **Client:** `electron-updater` (Windows, Linux AppImage); custom download-and-replace flow on macOS (unsigned).
- **Bundled daemon:** runs from a copy per version outside the app (ADR-0057), so installing an
  update never stops it or the supervisor. Updated by the client after the client updates
  (ADR-0058: the app asks an older engine to stop over the local pipe and starts its own; the
  supervisor keeps running, and the new engine reconnects to it). Apps keep running (ADR-0013).
- **Server daemon:** `selfhost update` (binary), `docker pull` + restart (container), or package manager. The client shows
  "update available" for remote daemons to users with `DAEMON_UPDATE`.
- **Compatibility:** client supports daemon API current + previous major (see [05](05-api-and-transport.md)).
- Channels: `stable`, `beta`, `v0` (legacy maintenance).

## v0 → v1 (ADR-0017)

```mermaid
flowchart TD
    A[v0.40.x user] -->|auto-update| B[v0.41 bridge release]
    B --> C[Full backup of v0 data]
    C --> D{User choice}
    D -->|Stay on v0| E[v0 channel: maintenance fixes]
    D -->|Upgrade| F[Updater switches to v1 channel<br/>same appId → in-place install]
    F --> G[v1 first launch]
    G --> H[Install + start local daemon agent]
    H --> I[v0 importer]
    I --> J[Adopt still-running v0 processes]
    J --> K[Onboarding: 'What's new in V1']
```

### Importer mapping

| v0 (`data.json` st.db / legacy `projects.sqlite`) | V1 |
|---|---|
| `categories {id, name, order, uuid}` | `Category` |
| `projects {name, path, description, icon, order, uuid, categoryId}` | `Project` + one `Service` |
| `script`, `type`, `nodeVersionId`, `pythonVersionId` | Service `Source(localPath)` + plan with custom start command; detectors run afterwards to *suggest* an upgraded plan |
| `env` | `EnvVar`s (marked secret by heuristic: names containing KEY/TOKEN/SECRET/PASSWORD) |
| `autoStart` | `service.autoStart` |
| `clearLogsBeforeStart` | service log setting |
| `tunnelMode`, `tunnelPort`, `tunnelConfig`, `autoStartTunnel` | `Exposure (cloudflare-quick | cloudflare-named)` |
| `encryptedTunnelToken` | decrypted by client main (same machine safeStorage) → daemon secret |
| `pid` | adoption hint: verify process identity before adopting |
| overview layouts / editor state (renderer storage) | per-user UI state |
| installed runtimes (`runtimes/` dir + index) | registered as managed runtimes (or re-downloaded) |

Idempotent via `legacy_v0_id` / `uuid`; re-runnable from Settings; never deletes v0 data.
